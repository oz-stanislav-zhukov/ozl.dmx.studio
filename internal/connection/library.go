package connection

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const maxLibrary = 64 << 20

var libraryStamp = regexp.MustCompile(`^[0-9]{1,12}\.[0-9]{1,12}$`)

// The player's Engine library is only read here. A copy taken while Engine was
// writing is refused, the next request gets a whole one.
const readLibrary = `for f in /media/*/"Engine Library"/Database2/m.db; do
case "$f" in */az01-internal/*) continue;; esac
[ -z "$DRIVE" ] || [ "$f" = "/media/$DRIVE/Engine Library/Database2/m.db" ] || continue
[ ! -s "$f-wal" ] || exit 3
[ -f "$f" ] || continue
s=$(stat -c %s.%Y "$f"); echo "$s"
[ "$s" = "$KNOWN" ] && exit 0
[ -s "$f-journal" ] && exit 3
gzip -1 -c "$f" || exit 3
[ -s "$f-journal" ] && exit 3
[ ! -s "$f-wal" ] || exit 3
[ "$(stat -c %s.%Y "$f")" = "$s" ] || exit 3
exit 0
done
exit 4`

// Library returns the gzipped m.db of the player's USB or SD card, or no data
// when it is still the copy the caller already has.
func (m *Manager) Library(ctx context.Context, known string) (stamp string, data []byte, err error) {
	return m.LibraryOnDrive(ctx, known, "")
}

func (m *Manager) LibraryOnDrive(ctx context.Context, known, drive string) (stamp string, data []byte, err error) {
	if drive == "." || drive == ".." || len(drive) > 255 || strings.ContainsAny(drive, "/'\x00\r\n") {
		return "", nil, errors.New("invalid drive")
	}
	if known != "" && !libraryStamp.MatchString(known) {
		return "", nil, errors.New("invalid library stamp")
	}
	m.mu.RLock()
	ok := !m.closed && m.connected && m.active != nil
	var c Config
	if ok {
		c = *m.active
	}
	m.mu.RUnlock()
	if !ok {
		return "", nil, errors.New("console is not connected")
	}
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	args := append([]string{"-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=" + strconv.Itoa(c.ConnectTimeoutSec),
		"-o", "ConnectionAttempts=1", "-p", strconv.Itoa(c.SSHPort)}, m.identity()...)
	cmd := exec.CommandContext(ctx, m.binary, append(args, c.Destination(), "DRIVE='"+drive+"'; KNOWN="+known+"; "+readLibrary)...)
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return "", nil, err
	}
	if err = cmd.Start(); err != nil {
		return "", nil, err
	}
	out, readErr := io.ReadAll(io.LimitReader(pipe, maxLibrary+1))
	if len(out) > maxLibrary {
		cancel()
	}
	if err = cmd.Wait(); err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() == 4 {
			return "", nil, errors.New("no Engine library on the console")
		}
		return "", nil, err
	}
	if readErr != nil {
		return "", nil, readErr
	}
	head, data, found := bytes.Cut(out, []byte("\n"))
	stamp = strings.TrimSpace(string(head))
	if !found || !libraryStamp.MatchString(stamp) {
		return "", nil, errors.New("unexpected library answer")
	}
	return stamp, data, nil
}
