package nativewave

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func emptyRollbackFixture(t *testing.T) (base, name string, tr LocalTrack, wanted []byte) {
	t.Helper()
	base = t.TempDir()
	const volume = "Owned offline volume"
	addAudio(t, base, volume, "Music", "Exact.flac")
	wanted = []byte{6, 130, 9, 10, 20, 230, 200, 5, 7}
	track, wave := packedAnalysis(t, 91.45, 91, wanted)
	fixtureCatalog(t, base, volume, func(db *sql.DB) {
		db.SetMaxOpenConns(1)
		var mode string
		if err := db.QueryRow("PRAGMA journal_mode=TRUNCATE").Scan(&mode); err != nil || mode != "truncate" {
			t.Fatalf("unable to create a real TRUNCATE-mode SQLite fixture: mode %q err %v", mode, err)
		}
		insertRow(t, db, 41, "../Music/Exact.flac", track, wave)
	})
	name = filepath.Join(base, volume, filepath.FromSlash(catalogPath))
	stat, err := os.Lstat(name + "-journal")
	if err != nil || !stat.Mode().IsRegular() || stat.Size() != 0 {
		t.Fatalf("SQLite did not leave a regular empty rollback journal: %v", err)
	}
	tr = LocalTrack{
		MediaRef:     "net://" + localID + "/" + volume + "/Music/Exact.flac",
		OwnNetworkID: localID, DurationMS: 91450,
	}
	return
}

func fixtureVolumeProof(string, fs.FileInfo, ...string) (mountProof, error) {
	return mountProof{id: 13, parent: 1, major: 8, minor: 2}, nil
}

func requireOutcome(t *testing.T, err error, want Outcome) {
	t.Helper()
	if !errors.Is(err, ErrUnavailable) || OutcomeFor(err) != want {
		t.Fatalf("got %s, want %s", OutcomeFor(err), want)
	}
}

func TestEngineSQLiteReadOnlyWithRegularEmptyRollbackJournal(t *testing.T) {
	base, name, tr, wanted := emptyRollbackFixture(t)
	beforeDB, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	before, err := os.Lstat(name + "-journal")
	if err != nil {
		t.Fatal(err)
	}
	got, err := readLocal(context.Background(), base, tr, fixtureVolumeProof)
	if err != nil || got.TrackID != 41 || !bytes.Equal(got.Bands, wanted) {
		t.Fatalf("real empty journal blocked wrong row: %v; decoded %v", err, got.Bands)
	}
	after, err := os.Lstat(name + "-journal")
	if err != nil || after.Size() != 0 || !os.SameFile(before, after) || !after.ModTime().Equal(before.ModTime()) {
		t.Fatalf("read altered the journal: %v", err)
	}
	afterDB, err := os.ReadFile(name)
	if err != nil || !bytes.Equal(beforeDB, afterDB) {
		t.Fatal("the exact DB changed during a read")
	}
	db, err := sql.Open("sqlite", readOnlyDSN(name))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("PRAGMA query_only=OFF; DELETE FROM Track"); err == nil {
		t.Fatal("read-only SQLite opened for writing even after its query-only pragma was disabled")
	}
}

func TestSQLiteDoesNotBypassAnExclusiveEngineWriter(t *testing.T) {
	base, name, tr, _ := emptyRollbackFixture(t)
	ctx := context.Background()
	writer, err := sql.Open("sqlite", name)
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Close()
	conn, err := writer.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "BEGIN EXCLUSIVE"); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	got, err := readLocal(ctx, base, tr, fixtureVolumeProof)
	requireOutcome(t, err, OutcomeCatalogBusy)
	if len(got.Bands) != 0 || time.Since(start) > 500*time.Millisecond {
		t.Fatal("reader bypassed normal SQLite writer locking or failed to bound busy time")
	}
	if _, err := conn.ExecContext(ctx, "ROLLBACK"); err != nil {
		t.Fatal(err)
	}
	if got, err := readLocal(ctx, base, tr, fixtureVolumeProof); err != nil || got.TrackID != 41 {
		t.Fatalf("reader failed after the writer released its real lock: %v", err)
	}
}

func TestSQLiteRejectsColdOrHotNonemptyJournalAndSymlink(t *testing.T) {
	for _, kind := range []string{"nonempty", "real writer", "symlink", "directory"} {
		t.Run(kind, func(t *testing.T) {
			base, name, tr, _ := emptyRollbackFixture(t)
			journal := name + "-journal"
			switch kind {
			case "nonempty":
				if err := os.WriteFile(journal, []byte{0}, 0600); err != nil {
					t.Fatal(err)
				}
			case "real writer":
				db, err := sql.Open("sqlite", name)
				if err != nil {
					t.Fatal(err)
				}
				defer db.Close()
				db.SetMaxOpenConns(1)
				if _, err := db.Exec("PRAGMA journal_mode=TRUNCATE"); err != nil {
					t.Fatal(err)
				}
				tx, err := db.Begin()
				if err != nil {
					t.Fatal(err)
				}
				defer tx.Rollback()
				if _, err := tx.Exec("UPDATE Track SET title='synthetic writer'"); err != nil {
					t.Fatal(err)
				}
				stat, err := os.Lstat(journal)
				if err != nil || stat.Size() <= 0 {
					t.Fatal("real writer fixture has no active journal")
				}
			case "symlink", "directory":
				if err := os.Rename(journal, journal+".inactive"); err != nil {
					t.Fatal(err)
				}
				if kind == "symlink" {
					if err := os.Symlink(journal+".inactive", journal); err != nil {
						t.Skip("process cannot create a symlink in this offline environment")
					}
				} else if err := os.Mkdir(journal, 0700); err != nil {
					t.Fatal(err)
				}
			}
			got, err := readLocal(context.Background(), base, tr, fixtureVolumeProof)
			requireOutcome(t, err, OutcomeCatalogJournal)
			if len(got.Bands) != 0 {
				t.Fatal("analysis escaped a rejected journal")
			}
			if _, err := os.Lstat(journal); err != nil {
				t.Fatal("rejected journal path disappeared")
			}
		})
	}
}

func TestSQLiteRejectsJournalChangeUnderLockAndAfterRead(t *testing.T) {
	for _, kind := range []string{"size", "inode", "mtime", "removed", "appeared"} {
		t.Run(kind, func(t *testing.T) {
			base, name, _, _ := emptyRollbackFixture(t)
			journal := name + "-journal"
			if kind == "appeared" {
				if err := os.Remove(journal); err != nil {
					t.Fatal(err)
				}
			}
			root, err := os.OpenRoot(base)
			if err != nil {
				t.Fatal(err)
			}
			defer root.Close()
			parts := []string{"Owned offline volume", "Engine Library", "Database2", "m.db"}
			info, err := containedInfo(root, parts, false)
			if err != nil {
				t.Fatal(err)
			}
			state, err := preflightCatalog(root, parts, info)
			if err != nil {
				t.Fatal(err)
			}
			checks := 0
			got, err := catalogOverview(context.Background(), name, "../Music/Exact.flac", func() error {
				checks++
				if checks == 2 { // identity check while real read transaction holds the shared lock
					var err error
					switch kind {
					case "size":
						err = os.WriteFile(journal, []byte{0x10}, 0600)
					case "inode":
						if err = os.Rename(journal, journal+".old"); err == nil {
							err = os.WriteFile(journal, nil, 0600)
						}
					case "mtime":
						stamp := time.Now().Add(-time.Hour)
						err = os.Chtimes(journal, stamp, stamp)
					case "removed":
						err = os.Remove(journal)
					case "appeared":
						err = os.WriteFile(journal, nil, 0600)
					}
					if err != nil {
						t.Fatal(err)
					}
				}
				return state.verify(root)
			})
			want := OutcomeCatalogJournalChanged
			if kind == "size" {
				want = OutcomeCatalogJournal
			}
			requireOutcome(t, err, want)
			if checks != 2 || len(got.Bands) != 0 {
				t.Fatal("journal change not caught under the transaction")
			}
		})
	}
	base, name, tr, _ := emptyRollbackFixture(t)
	calls := 0
	got, err := readLocal(context.Background(), base, tr, func(string, fs.FileInfo, ...string) (mountProof, error) {
		calls++
		if calls == 2 { // after decoder/mount read; before the final journal identity check
			stamp := time.Now().Add(-time.Hour)
			if err := os.Chtimes(name+"-journal", stamp, stamp); err != nil {
				t.Fatal(err)
			}
		}
		return mountProof{id: 13, parent: 1, major: 8, minor: 2}, nil
	})
	requireOutcome(t, err, OutcomeCatalogJournalChanged)
	if len(got.Bands) != 0 || calls != 2 {
		t.Fatal("journal change after catalog read was not caught")
	}
}

func TestNativeOutcomesSeparateLookupPhases(t *testing.T) {
	for _, kind := range []struct {
		name, sql string
		want      Outcome
	}{
		{"path spelling unchanged", "UPDATE Track SET path='Music/Exact.flac'", OutcomeTrackMissing},
		{"name is case-sensitive", "UPDATE Track SET path='../Music/exact.flac'", OutcomeTrackMissing},
		{"duplicate exact path", "INSERT INTO Track VALUES(91,'../Music/Exact.flac','fixture')", OutcomeTrackDuplicate},
		{"track schema", "DROP TABLE Track", OutcomeTrackQuery},
		{"analysis missing", "DELETE FROM PerformanceData", OutcomePerformanceMissing},
		{"analysis duplicate", "INSERT INTO PerformanceData SELECT * FROM PerformanceData", OutcomePerformanceDuplicate},
		{"analysis schema", "DROP TABLE PerformanceData", OutcomePerformanceQuery},
		{"analysis NULL bytes", "UPDATE PerformanceData SET trackData=NULL", OutcomePerformanceType},
		{"analysis text", "UPDATE PerformanceData SET overviewWaveFormData='wrong'", OutcomePerformanceType},
		{"track envelope", "UPDATE PerformanceData SET trackData=x'000001'", OutcomeTrackFormat},
		{"overview envelope", "UPDATE PerformanceData SET overviewWaveFormData=x'000001'", OutcomeWaveFormat},
	} {
		t.Run(kind.name, func(t *testing.T) {
			base, name, tr, _ := emptyRollbackFixture(t)
			db, err := sql.Open("sqlite", name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(kind.sql); err != nil {
				t.Fatal(err)
			}
			if err := db.Close(); err != nil {
				t.Fatal(err)
			}
			got, err := readLocal(context.Background(), base, tr, fixtureVolumeProof)
			requireOutcome(t, err, kind.want)
			if len(got.Bands) != 0 {
				t.Fatal("invalid source produced amplitudes")
			}
		})
	}
	base, _, tr, _ := emptyRollbackFixture(t)
	tr.DurationMS += 251
	_, err := readLocal(context.Background(), base, tr, fixtureVolumeProof)
	requireOutcome(t, err, OutcomeDuration)
	// 0.2.11: a different Engine label resolves only to the single mount
	// proven by this exact file and its own catalog (volume_fallback.go).
	tr.DurationMS -= 251
	tr.MediaRef = "net://" + localID + "/Engine label/Music/Exact.flac"
	if got, err := readLocal(context.Background(), base, tr, fixtureVolumeProof); err != nil || got.TrackID != 41 {
		t.Fatalf("unique proven mount not used: %v", err)
	}
	tr.MediaRef = "net://" + localID + "/Engine label/Music/Missing.flac"
	_, err = readLocal(context.Background(), base, tr, fixtureVolumeProof)
	requireOutcome(t, err, OutcomeVolume)
}
