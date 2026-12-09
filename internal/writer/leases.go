package writer

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"webrerun/internal/kv"
)

type Balancer struct {
	store        *kv.Store
	id, address  string
	partitions   int
	input        chan<- jetstream.Msg
	nodeRevision uint64
	owned        map[int]ownership
}

type ownership struct {
	revision uint64
	cancel   context.CancelFunc
	done     chan struct{}
}

func NewBalancer(store *kv.Store, id, address string, partitions int, input chan<- jetstream.Msg) *Balancer {
	return &Balancer{store: store, id: base64.RawURLEncoding.EncodeToString([]byte(id)), address: address, partitions: partitions, input: input, owned: map[int]ownership{}}
}

func LeaseKey(partition int) string { return fmt.Sprintf("partition.%d", partition) }

func (b *Balancer) Run(ctx context.Context) {
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	defer b.stop()
	for {
		call, cancel := context.WithTimeout(ctx, 4*time.Second)
		err := b.tickWithLifetime(call, ctx)
		cancel()
		if err != nil && ctx.Err() == nil {
			slog.Warn("balance writer partitions", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (b *Balancer) tick(ctx context.Context) error { return b.tickWithLifetime(ctx, ctx) }

func (b *Balancer) tickWithLifetime(ctx, lifetime context.Context) error {
	var revision uint64
	var err error
	if b.nodeRevision == 0 {
		revision, err = b.store.Nodes.Create(ctx, b.id, []byte(b.address))
	} else {
		revision, err = b.store.Nodes.Update(ctx, b.id, []byte(b.address), b.nodeRevision)
	}
	if err != nil {
		// A timed-out update may have succeeded. Stop consumption until the
		// potentially renewed registration has expired.
		b.nodeRevision = 0
		b.dropConsumers(ctx)
		return fmt.Errorf("register writer: %w", err)
	}
	b.nodeRevision = revision
	keys, err := b.store.Nodes.Keys(ctx)
	if err != nil && !errors.Is(err, jetstream.ErrNoKeysFound) {
		b.dropConsumers(ctx)
		return err
	}
	share := (b.partitions + max(1, len(keys)) - 1) / max(1, len(keys))
	owned := make([]int, 0, len(b.owned))
	for p := range b.owned {
		owned = append(owned, p)
	}
	sort.Ints(owned)
	for i, p := range owned {
		if i >= share {
			b.release(ctx, p)
			continue
		}
		item := b.owned[p]
		rev, err := b.store.Leases.Update(ctx, LeaseKey(p), []byte(b.id), item.revision)
		if err != nil {
			b.release(ctx, p)
			continue
		}
		item.revision = rev
		b.owned[p] = item
	}
	for p := 0; p < b.partitions && len(b.owned) < share; p++ {
		if _, ok := b.owned[p]; ok {
			continue
		}
		rev, err := b.store.Leases.Create(ctx, LeaseKey(p), []byte(b.id))
		if errors.Is(err, jetstream.ErrKeyExists) {
			continue
		}
		if err != nil {
			return err
		}
		consumer, cancel := context.WithCancel(lifetime)
		done := make(chan struct{})
		b.owned[p] = ownership{rev, cancel, done}
		go b.consume(consumer, p, done)
	}
	return nil
}

func (b *Balancer) consume(ctx context.Context, p int, done chan struct{}) {
	defer close(done)
	name := fmt.Sprintf("w-p%d", p)
	config := jetstream.ConsumerConfig{Durable: name, FilterSubject: fmt.Sprintf("rec.%d.*", p), AckPolicy: jetstream.AckExplicitPolicy, AckWait: 30 * time.Second, MaxAckPending: 512, MaxDeliver: maxDeliveries}
	for ctx.Err() == nil {
		c, err := b.store.JS.CreateOrUpdateConsumer(ctx, kv.Stream, config)
		if err == nil {
			err = b.fetch(ctx, c)
		}
		if err != nil && ctx.Err() == nil {
			slog.Warn("consume recording partition", "partition", p, "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
	}
}

func (b *Balancer) fetch(ctx context.Context, c jetstream.Consumer) error {
	for ctx.Err() == nil {
		messages, err := c.Fetch(32, jetstream.FetchMaxBytes((6<<20)+(64<<10)), jetstream.FetchMaxWait(time.Second))
		if err != nil {
			return err
		}
		for msg := range messages.Messages() {
			select {
			case b.input <- msg:
			case <-ctx.Done():
				_ = msg.NakWithDelay(time.Second)
				for pending := range messages.Messages() {
					_ = pending.NakWithDelay(time.Second)
				}
				return ctx.Err()
			}
		}
		if err := messages.Error(); err != nil {
			return err
		}
	}
	return ctx.Err()
}

func (b *Balancer) release(ctx context.Context, p int) {
	item := b.owned[p]
	item.cancel()
	select {
	case <-item.done:
	case <-ctx.Done():
	}
	_ = b.store.Leases.Delete(ctx, LeaseKey(p), jetstream.LastRevision(item.revision))
	delete(b.owned, p)
}

func (b *Balancer) dropConsumers(ctx context.Context) {
	for _, item := range b.owned {
		item.cancel()
	}
	for p := range b.owned {
		b.release(ctx, p)
	}
}

func (b *Balancer) stop() {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	b.dropConsumers(ctx)
	if b.nodeRevision != 0 {
		_ = b.store.Nodes.Delete(ctx, b.id, jetstream.LastRevision(b.nodeRevision))
		b.nodeRevision = 0
	}
}

// A failed spool/state write can redeliver every two seconds. Keep at
// least the stream's full 24-hour retry window at that cadence.
const maxDeliveries = 24*60*60/2 + 1

func WatchMaxDeliveries(nc *nats.Conn) (*nats.Subscription, error) {
	return nc.Subscribe("$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES."+kv.Stream+".*", func(msg *nats.Msg) {
		var event struct {
			Consumer   string `json:"consumer"`
			Sequence   uint64 `json:"stream_seq"`
			Deliveries uint64 `json:"deliveries"`
		}
		if json.Unmarshal(msg.Data, &event) == nil {
			slog.Error("recording batch delivery exhausted", "consumer", event.Consumer, "stream_sequence", event.Sequence, "deliveries", event.Deliveries)
		}
	})
}
