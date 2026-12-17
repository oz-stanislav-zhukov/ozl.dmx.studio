package profiles

import (
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

//go:embed builtin/*.json
var builtin embed.FS

// Load preserves the legacy external-file override behavior. Profile source is
// data only; the controller helper validates channel definitions before Apply.
func Load(directory string) ([]json.RawMessage, error) {
	entries, err := builtin.ReadDir("builtin")
	if err != nil {
		return nil, err
	}
	byFile := map[string][]byte{}
	for _, entry := range entries {
		data, err := builtin.ReadFile("builtin/" + entry.Name())
		if err != nil {
			return nil, err
		}
		byFile[entry.Name()] = data
	}
	if directory != "" {
		entries, err := os.ReadDir(directory)
		if err != nil && !os.IsNotExist(err) {
			return nil, err
		}
		for _, entry := range entries {
			if entry.IsDir() || !strings.HasSuffix(strings.ToLower(entry.Name()), ".json") {
				continue
			}
			file, err := os.Open(filepath.Join(directory, entry.Name()))
			if err != nil {
				return nil, err
			}
			data, err := io.ReadAll(io.LimitReader(file, 65537))
			file.Close()
			if err != nil {
				return nil, err
			}
			byFile[entry.Name()] = data
		}
	}
	names := make([]string, 0, len(byFile))
	for name := range byFile {
		names = append(names, name)
	}
	sort.Strings(names)
	out := []json.RawMessage{}
	used := map[string]bool{}
	for _, filename := range names {
		data := byFile[filename]
		var def struct {
			Name     string            `json:"name"`
			Version  int               `json:"version"`
			Channels []json.RawMessage `json:"channels"`
		}
		if len(data) > 65536 || json.Unmarshal(data, &def) != nil || def.Name == "" || def.Version != 1 || len(def.Channels) < 1 || len(def.Channels) > 512 {
			return nil, fmt.Errorf("invalid profile file %s", filename)
		}
		if used[def.Name] {
			return nil, fmt.Errorf("duplicate profile name %s", def.Name)
		}
		used[def.Name] = true
		out = append(out, json.RawMessage(data))
	}
	return out, nil
}
