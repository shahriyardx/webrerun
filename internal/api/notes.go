package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"slices"
	"strings"
	"time"

	"webrerun/internal/httpx"
	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type replayNote struct {
	ID      string `json:"id"`
	Offset  int64  `json:"offset_ms"`
	Text    string `json:"text"`
	Author  string `json:"author"`
	Created int64  `json:"created_at"`
}

func (d *Data) readNotes(ctx context.Context, key string) ([]replayNote, error) {
	r, err := d.blobs.Get(ctx, key)
	if errors.Is(err, fs.ErrNotExist) {
		return []replayNote{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer r.Close()
	var notes []replayNote
	err = json.NewDecoder(io.LimitReader(r, 1<<20)).Decode(&notes)
	return notes, err
}

func (d *Data) notes(w http.ResponseWriter, r *http.Request) {
	project, sid := r.PathValue("project"), r.PathValue("sid")
	session, err := d.lookup(r.Context(), project, sid)
	if err != nil {
		reply(w, err)
		return
	}
	key := model.BlobPrefix(time.UnixMilli(session.StartedAt), project, sid) + "notes.json"
	if r.Method == http.MethodGet {
		notes, err := d.readNotes(r.Context(), key)
		if err != nil {
			reply(w, err)
			return
		}
		httpx.JSON(w, 200, notes)
		return
	}
	var input replayNote
	if r.Method == http.MethodPost {
		if err := httpx.ReadJSON(w, r, &input); err != nil {
			reply(w, fault{400, err.Error()})
			return
		}
		input.Text = strings.TrimSpace(input.Text)
		if len(input.Text) == 0 || len(input.Text) > 2000 || input.Offset < 0 || input.Offset > max(0, session.LastSeen-session.StartedAt) {
			reply(w, fault{400, "provide a note and a timestamp within the recording"})
			return
		}
		input.ID, input.Author, input.Created = rand.Text(), actor(r.Context()).Traits.Email, time.Now().UnixMilli()
	}
	err = d.shared.WithRecordingLease(r.Context(), project, sid, func(ctx context.Context) error {
		deleted, err := d.shared.Deleted(ctx, project, sid)
		if err != nil {
			return err
		}
		if deleted {
			return kv.ErrNotFound
		}
		notes, err := d.readNotes(ctx, key)
		if err != nil {
			return err
		}
		if r.Method == http.MethodPost {
			if len(notes) >= 100 {
				return fault{409, "remove a note before adding another"}
			}
			notes = append(notes, input)
		} else {
			index := slices.IndexFunc(notes, func(note replayNote) bool { return note.ID == r.PathValue("id") })
			if index < 0 {
				return kv.ErrNotFound
			}
			notes = slices.Delete(notes, index, index+1)
		}
		data, err := json.Marshal(notes)
		if err != nil {
			return err
		}
		return d.blobs.Put(ctx, key, bytes.NewReader(data), int64(len(data)))
	})
	if err != nil {
		reply(w, err)
		return
	}
	w.WriteHeader(204)
}
