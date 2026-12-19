package connection

import (
	"os"
	"path/filepath"
)

// identity adds the SSH key and host record that Studio's account sync placed
// beside connection.json. The user's own keys keep working next to them.
func (m *Manager) identity() []string {
	directory := filepath.Dir(m.path)
	var args []string
	if key := filepath.Join(directory, "numark_ssh_key"); isFile(key) {
		args = append(args, "-i", key)
		// ssh stops adding the default keys once -i is given.
		if home, err := os.UserHomeDir(); err == nil {
			for _, name := range []string{"id_ed25519", "id_ecdsa", "id_rsa"} {
				if own := filepath.Join(home, ".ssh", name); isFile(own) {
					args = append(args, "-i", own)
				}
			}
		}
	}
	if hosts := filepath.Join(directory, "numark_known_hosts"); isFile(hosts) {
		args = append(args, "-o", `UserKnownHostsFile=~/.ssh/known_hosts "`+filepath.ToSlash(hosts)+`"`)
	}
	return args
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}
