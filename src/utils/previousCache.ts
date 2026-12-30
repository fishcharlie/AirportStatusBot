import * as fs from "fs";
import { XMLParser } from "fast-xml-parser";

const DEFAULT_REFRESH_INTERVAL_SECONDS = 60;
const REFRESH_INTERVAL_MULTIPLIER = 5;
export const DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS = 5 * 60 * 1000;
const FUTURE_MTIME_TOLERANCE_MS = 5000;

export interface PreviousXMLCacheResult {
	parsed: { [key: string]: any } | undefined;
	isRecent: boolean;
}

/**
 * Returns the maximum age (in milliseconds) for a cached previous.xml file
 * to still be considered recent enough to use on the first run after restart.
 */
export function getMaxPreviousCacheAgeMs(refreshIntervalSeconds: number): number {
	const safeIntervalSeconds = Number.isFinite(refreshIntervalSeconds) && refreshIntervalSeconds > 0
		? refreshIntervalSeconds
		: DEFAULT_REFRESH_INTERVAL_SECONDS;
	return Math.max(safeIntervalSeconds * REFRESH_INTERVAL_MULTIPLIER * 1000, DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS);
}

/**
 * Reads and parses the cached previous.xml file, and determines whether it is
 * valid FAA status XML and recent enough (within maxAgeMs) to use on first run.
 */
export function readPreviousXMLCache(previousPath: string, maxAgeMs: number, now: number = Date.now()): PreviousXMLCacheResult {
	if (!fs.existsSync(previousPath)) {
		return { "parsed": undefined, "isRecent": false };
	}

	try {
		const stats = fs.statSync(previousPath);
		const previousXML = fs.readFileSync(previousPath, "utf8");
		if (!previousXML.trim()) {
			return { "parsed": undefined, "isRecent": false };
		}

		const parsed = new XMLParser({
			"ignoreAttributes": false,
		}).parse(previousXML);

		if (!parsed || typeof parsed !== "object" || !parsed.AIRPORT_STATUS_INFORMATION || typeof parsed.AIRPORT_STATUS_INFORMATION !== "object") {
			return { "parsed": undefined, "isRecent": false };
		}

		const ageMs = now - stats.mtimeMs;
		const isRecent = ageMs >= -FUTURE_MTIME_TOLERANCE_MS && ageMs <= maxAgeMs;

		return { parsed, isRecent };
	} catch (e) {
		console.error("Failed to read cached previous.xml:", e);
		return { "parsed": undefined, "isRecent": false };
	}
}

/**
 * Determines whether a run should diff delays and post updates.
 * On the first run in production, posting is only allowed when a recent valid
 * previous.xml cache is available so restarts don't miss brief changes or post duplicates.
 */
export function shouldProcessRun(firstRun: boolean, nodeEnv: string | undefined, hasRecentPreviousCache: boolean): boolean {
	return !firstRun || nodeEnv !== "production" || hasRecentPreviousCache;
}
