package nativewave

import (
	"context"
	"errors"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

// Outcome is a fixed private diagnostic code. Underlying OS and SQLite
// errors can contain labels/paths and must never appear in HTTP or logs.
type Outcome string

const (
	OutcomeIneligible            Outcome = "ineligible"
	OutcomeQueued                Outcome = "queued"
	OutcomeReading               Outcome = "reading"
	OutcomeReady                 Outcome = "ready"
	OutcomeUnknown               Outcome = "unavailable"
	OutcomeMediaRoot             Outcome = "media_root_unavailable"
	OutcomeVolume                Outcome = "volume_not_found_or_unsafe"
	OutcomeMountTable            Outcome = "mount_table_unavailable"
	OutcomeMountMissing          Outcome = "mount_no_exact"
	OutcomeMountOverlay          Outcome = "mount_leaf_overlay"
	OutcomeMountStack            Outcome = "mount_stacked"
	OutcomeMountSubtree          Outcome = "mount_not_volume_root"
	OutcomeMountSource           Outcome = "mount_not_local_block"
	OutcomeMountDevice           Outcome = "mount_device_mismatch"
	OutcomeLibraryIdentity       Outcome = "engine_library_identity_mismatch"
	OutcomeTrackFile             Outcome = "audio_stat_missing_or_unsafe"
	OutcomeCatalogFile           Outcome = "catalog_stat_missing_or_unsafe"
	OutcomeCatalogHeader         Outcome = "catalog_unreadable_or_not_sqlite"
	OutcomeCatalogMode           Outcome = "catalog_mode_unsupported"
	OutcomeCatalogJournal        Outcome = "catalog_rollback_journal"
	OutcomeCatalogJournalChanged Outcome = "catalog_rollback_journal_changed"
	OutcomeCatalogBusy           Outcome = "catalog_busy"
	OutcomeCatalogSidecars       Outcome = "catalog_wal_sidecars_unavailable"
	OutcomeCatalogConnection     Outcome = "catalog_read_connection"
	OutcomeTrackQuery            Outcome = "track_schema_or_query"
	OutcomeTrackMissing          Outcome = "track_exact_row_missing"
	OutcomeTrackDuplicate        Outcome = "track_exact_row_multiple"
	OutcomePerformanceQuery      Outcome = "analysis_schema_or_query"
	OutcomePerformanceMissing    Outcome = "analysis_row_missing"
	OutcomePerformanceDuplicate  Outcome = "analysis_row_multiple"
	OutcomePerformanceType       Outcome = "analysis_blobs_missing_or_wrong_type"
	OutcomeTrackFormat           Outcome = "track_data_format"
	OutcomeWaveFormat            Outcome = "overview_data_format"
	OutcomeCoverage              Outcome = "overview_coverage_mismatch"
	OutcomeDuration              Outcome = "track_duration_mismatch"
	OutcomeIdentityChanged       Outcome = "mount_or_file_changed"
	OutcomeDeadline              Outcome = "lookup_deadline"
	OutcomeAssetShape            Outcome = "overview_outside_wire_limits"
	OutcomeStale                 Outcome = "sample_no_longer_fresh"
)

type lookupFailure struct{ code Outcome }

func (f lookupFailure) Error() string { return string(f.code) }
func (f lookupFailure) Unwrap() error { return ErrUnavailable }
func fail(code Outcome) error         { return lookupFailure{code} }

func failedQuery(ctx context.Context, code Outcome, err error) error {
	if ctx.Err() != nil {
		return fail(OutcomeDeadline)
	}
	var sqlErr *sqlite.Error
	if errors.As(err, &sqlErr) {
		if sqlErr.Code() == sqlite3.SQLITE_READONLY_ROLLBACK {
			return fail(OutcomeCatalogJournal)
		}
		switch sqlErr.Code() & 0xff {
		case sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED:
			return fail(OutcomeCatalogBusy)
		}
	}
	return fail(code)
}

func OutcomeFor(err error) Outcome {
	var failure lookupFailure
	switch {
	case err == nil:
		return OutcomeReady
	case errors.As(err, &failure):
		return failure.code
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return OutcomeDeadline
	default:
		return OutcomeUnknown
	}
}
