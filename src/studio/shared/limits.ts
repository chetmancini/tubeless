export const STUDIO_JSON_REQUEST_BYTES = 65_536;
export const STUDIO_HISTORY_QUERY_LIMIT = 4_096;
export const STUDIO_HISTORY_PAGE_SIZE = 50;
/** Active top-level runs shown on the Activity overview. */
export const STUDIO_ACTIVITY_LIVE_LIMIT = 6;
/** Recent run outcomes kept per pipeline for the navigation rail. */
export const STUDIO_PIPELINE_RECENT_RUNS = 10;
/** Pipelines summarized in one snapshot, most recently active first. */
export const STUDIO_PIPELINE_LIMIT = 1_000;
/** Direct child runs returned for one parent step. Matches the graph's drawn cap. */
export const STUDIO_CHILD_PAGE_SIZE = 16;

/** Maximum scanned events and encoded JSON bytes per Studio log page. */
export const STUDIO_LOG_SCAN_LIMIT = 512;
export const STUDIO_LOG_PAGE_BYTES = 256 * 1024;
