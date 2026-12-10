package writer

import (
	"math"
	"strings"
	"testing"

	"webrerun/internal/ch"
	"webrerun/internal/model"
)

func at(v float64) *float64 { return &v }

func TestSignalRowClicks(t *testing.T) {
	key := ch.Key{Project: "p", SID: "s"}
	click := model.Signal{Kind: "click", Name: "Add to cart", URL: "https://shop.test/cart", X: at(0.25), Y: at(0.5),
		Selector: "form.buy > button#add", Tag: "button"}
	row, ok := signalRow(click, key, "start", "ts")
	if !ok || row.Name != "Add to cart" || row.URL != click.URL || row.X != 0.25 || row.Y != 0.5 ||
		row.Selector != click.Selector || row.Tag != "button" {
		t.Fatalf("click row = %+v, %v", row, ok)
	}

	long := click
	long.Name, long.Selector, long.URL = strings.Repeat("a", 500), strings.Repeat("b", 500), strings.Repeat("c", 5000)
	long.Tag = "Bad Tag"
	row, ok = signalRow(long, key, "start", "ts")
	if !ok || len(row.Name) != maxClickText || len(row.Selector) != maxSelector || len(row.URL) != maxURL || row.Tag != "" {
		t.Fatalf("long row = %d %d %d %q", len(row.Name), len(row.Selector), len(row.URL), row.Tag)
	}

	for _, position := range [][2]*float64{{nil, at(0.5)}, {at(-0.1), at(0.5)}, {at(0.5), at(1.2)}, {at(math.NaN()), at(0)}, {at(math.Inf(1)), at(0)}} {
		bad := click
		bad.X, bad.Y = position[0], position[1]
		if _, ok := signalRow(bad, key, "start", "ts"); ok {
			t.Errorf("click without a valid position was kept: %v %v", position[0], position[1])
		}
		bad.Kind = "rage_click"
		row, ok := signalRow(bad, key, "start", "ts")
		if !ok || row.X != -1 || row.Y != -1 || row.Name != click.Name {
			t.Errorf("rage click without a position = %+v, %v", row, ok)
		}
	}

	dead := model.Signal{Kind: "dead_click"}
	if row, ok := signalRow(dead, key, "start", "ts"); !ok || row.X != -1 || row.URL != "" {
		t.Errorf("old dead click = %+v, %v", row, ok)
	}
}
