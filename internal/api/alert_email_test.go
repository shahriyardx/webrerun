package api

import (
	"bufio"
	"fmt"
	"net"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestAlertEmailUsesLocalSMTP(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	messages := make(chan string, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
		_, _ = fmt.Fprint(conn, "220 fixture SMTP\r\n")
		lines := bufio.NewScanner(conn)
		for lines.Scan() {
			if lines.Text() != "DATA" {
				_, _ = fmt.Fprint(conn, "250 OK\r\n")
				continue
			}
			_, _ = fmt.Fprint(conn, "354 End with .\r\n")
			var body strings.Builder
			for lines.Scan() && lines.Text() != "." {
				body.WriteString(lines.Text() + "\n")
			}
			messages <- body.String()
			_, _ = fmt.Fprint(conn, "250 OK\r\n")
			return
		}
	}()
	smtpURL := &url.URL{Scheme: "smtp", Host: listener.Addr().String()}
	email := emailAlerts{server: smtpURL, from: "webrerun@example.test"}
	const replay = "https://replay.example.test/sessions/abc/session?t=123"
	if err := email.send(t.Context(), "alerts@example.test", alertPayload{
		Kind: "new_error", Message: "Example error", ReplayURL: replay, Project: "abc",
	}, "test-delivery"); err != nil {
		t.Fatal(err)
	}
	select {
	case body := <-messages:
		if !strings.Contains(body, "New recorded error") || !strings.Contains(body, replay) ||
			!strings.Contains(body, "To: alerts@example.test") || !strings.Contains(body, "<test-delivery@webrerun.local>") {
			t.Fatal(body)
		}
	case <-time.After(time.Second):
		t.Fatal("the local SMTP receiver did not get the alert")
	}
}

func TestAlertEmailTextDropsControlCharacters(t *testing.T) {
	got := emailText("boom\r.\r\nMAIL FROM:<x@evil.test>\x00\u0085\tok\nnext")
	if want := "boom.\nMAIL FROM:<x@evil.test>\tok\nnext"; got != want {
		t.Fatalf("emailText = %q, want %q", got, want)
	}
}
