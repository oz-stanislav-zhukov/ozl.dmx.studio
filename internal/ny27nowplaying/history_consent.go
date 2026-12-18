package ny27nowplaying

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func historyConsentTag(p *Publisher) string {
	if p == nil {
		return ""
	}
	m := hmac.New(sha256.New, []byte(p.token))
	m.Write([]byte("ny27.public-history.local-consent.v1"))
	return "v1:" + hex.EncodeToString(m.Sum(nil))
}
func readHistoryPreference(path string, p *Publisher) (bool, error) {
	s, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil || !s.Mode().IsRegular() || s.Size() > 96 {
		return false, errors.New("invalid history preference")
	}
	f, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 97))
	if err != nil || len(b) > 96 {
		return false, errors.New("invalid history preference")
	}
	text := strings.TrimSpace(string(b))
	if text == "off" || text == "false" || text == "true" {
		return false, nil
	} // never migrate a boolean opt-in
	if len(text) != 67 || !strings.HasPrefix(text, "v1:") {
		return false, errors.New("invalid history preference")
	}
	_, err = hex.DecodeString(text[3:])
	if err != nil {
		return false, errors.New("invalid history preference")
	}
	return p != nil && hmac.Equal([]byte(text), []byte(historyConsentTag(p))), nil
}
func saveHistoryPreference(path string, p *Publisher, enabled bool) error {
	if _, err := readHistoryPreference(path, p); err != nil {
		return err
	}
	value := "off\n"
	if enabled {
		if p == nil {
			return errors.New("publisher unavailable")
		}
		value = historyConsentTag(p) + "\n"
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".ny27-history-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = io.WriteString(f, value); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
