package api

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/mail"
	"net/smtp"
	"net/url"
	"strings"
	"time"

	"webrerun/internal/kv"
	"webrerun/internal/model"
)

type emailAlerts struct {
	server     *url.URL
	from       string
	recipients map[string]string
}

func exactEmail(value string) bool {
	address, err := mail.ParseAddress(value)
	return err == nil && address.Address == value && !strings.ContainsAny(value, "\r\n")
}

// emailText drops control characters other than newline and tab from visitor-supplied
// text. A bare CR passes through net/smtp's dot-stuffing, and some receivers treat it
// as a line end, which would let recorded error text end the DATA section early.
func emailText(value string) string {
	return strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' || (r >= 0x20 && r != 0x7f && (r < 0x80 || r > 0x9f)) {
			return r
		}
		return -1
	}, value)
}

func ConfigureAlertEmail(alerts *Alerts, store *kv.Store, index Index, origin, raw, smtpURL, from string) (*Alerts, error) {
	if strings.TrimSpace(raw) == "" {
		return alerts, nil
	}
	var recipients map[string]string
	if err := json.Unmarshal([]byte(raw), &recipients); err != nil || recipients == nil {
		return nil, errors.New("WR_ALERT_EMAILS must map project IDs to email addresses")
	}
	if len(recipients) == 0 {
		return alerts, nil
	}
	server, err := url.Parse(smtpURL)
	if err != nil || (server.Scheme != "smtp" && server.Scheme != "smtps") || server.Hostname() == "" ||
		server.Path != "" || server.RawQuery != "" || server.Fragment != "" || !exactEmail(from) {
		return nil, errors.New("configure WR_ALERT_SMTP_URL and WR_ALERT_EMAIL_FROM for email alerts")
	}
	if alerts == nil {
		base, err := url.Parse(strings.TrimSuffix(origin, "/"))
		if err != nil || !alertHTTPURL(base) || base.Path != "" || base.RawQuery != "" || base.ForceQuery {
			return nil, errors.New("WR_UI_ORIGIN must be an HTTP origin for issue alerts")
		}
		alerts = &Alerts{store: store, index: index, origin: base.String()}
	}
	for project, recipient := range recipients {
		if !model.ProjectID.MatchString(project) || !exactEmail(recipient) {
			return nil, errors.New("WR_ALERT_EMAILS contains an invalid project ID or address")
		}
		if alerts.hooks[project] != nil {
			return nil, errors.New("configure one alert destination per project")
		}
	}
	alerts.email = &emailAlerts{server, from, recipients}
	return alerts, nil
}

func (a *emailAlerts) send(ctx context.Context, recipient string, payload alertPayload, deliveryID string) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	host, port := a.server.Hostname(), a.server.Port()
	if port == "" {
		port = "587"
		if a.server.Scheme == "smtps" {
			port = "465"
		}
	}
	remote := net.JoinHostPort(host, port)
	tlsConfig := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	var conn net.Conn
	var err error
	if a.server.Scheme == "smtps" {
		conn, err = (&tls.Dialer{Config: tlsConfig}).DialContext(ctx, "tcp", remote)
	} else {
		conn, err = (&net.Dialer{}).DialContext(ctx, "tcp", remote)
	}
	if err != nil {
		return errors.New("could not connect to alert SMTP server")
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	_ = conn.SetDeadline(deadline)
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return errors.New("alert SMTP server did not accept connection")
	}
	defer client.Close()

	if a.server.Scheme != "smtps" {
		if ok, _ := client.Extension("STARTTLS"); ok {
			if err := client.StartTLS(tlsConfig); err != nil {
				return errors.New("alert SMTP TLS negotiation failed")
			}
		} else if ip := net.ParseIP(host); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
			return errors.New("remote alert SMTP servers must support TLS")
		}
	}
	if a.server.User != nil {
		password, _ := a.server.User.Password()
		if err := client.Auth(smtp.PlainAuth("", a.server.User.Username(), password, host)); err != nil {
			return errors.New("alert SMTP authentication failed")
		}
	}
	if client.Mail(a.from) != nil || client.Rcpt(recipient) != nil {
		return errors.New("alert SMTP server rejected the envelope")
	}
	body, err := client.Data()
	if err != nil {
		return errors.New("alert SMTP server rejected the message")
	}
	subject := "New recorded error"
	if payload.Kind == "error_spike" {
		subject = "Recorded error spike"
	}
	_, writeErr := fmt.Fprintf(body, "From: %s\r\nTo: %s\r\nSubject: WebRerun - %s\r\nMessage-ID: <%s@webrerun.local>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\nProject %s\r\n%s\r\n\r\nOpen replay: %s\r\n",
		a.from, recipient, subject, deliveryID, payload.Project, emailText(payload.Message), payload.ReplayURL)
	if err := errors.Join(writeErr, body.Close()); err != nil {
		return errors.New("alert SMTP delivery failed")
	}
	return nil
}
