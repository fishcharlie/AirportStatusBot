import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { XMLParser } from "fast-xml-parser";
import { OurAirportsDataManager } from "../OurAirportsDataManager";
import { NaturalEarthDataManager } from "../NaturalEarthDataManager";
import { Status } from "../types/Status";
import {
	DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS,
	getMaxPreviousCacheAgeMs,
	readPreviousXMLCache,
	shouldProcessRun,
} from "./previousCache";

describe("getMaxPreviousCacheAgeMs", () => {
	test("returns 5 minutes for default 60s refreshInterval", () => {
		expect(getMaxPreviousCacheAgeMs(60)).toBe(DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS);
	});

	test("scales up for larger refreshInterval values", () => {
		expect(getMaxPreviousCacheAgeMs(120)).toBe(600_000);
	});

	test("clamps small refreshInterval values to at least 5 minutes", () => {
		expect(getMaxPreviousCacheAgeMs(10)).toBe(DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS);
	});

	test("falls back to default for non-positive or non-finite values", () => {
		expect(getMaxPreviousCacheAgeMs(0)).toBe(DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS);
		expect(getMaxPreviousCacheAgeMs(-30)).toBe(DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS);
		expect(getMaxPreviousCacheAgeMs(Number.NaN)).toBe(DEFAULT_MAX_PREVIOUS_CACHE_AGE_MS);
	});
});

describe("readPreviousXMLCache", () => {
	let tempDir: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "airportstatusbot-cache-test-"));
	});

	afterEach(() => {
		fs.rmSync(tempDir, { "recursive": true, "force": true });
	});

	test("returns undefined and isRecent=false when file does not exist", () => {
		const result = readPreviousXMLCache(path.join(tempDir, "previous.xml"), 300_000);
		expect(result).toStrictEqual({ "parsed": undefined, "isRecent": false });
	});

	test("returns undefined and isRecent=false when file is empty", () => {
		const cachePath = path.join(tempDir, "previous.xml");
		fs.writeFileSync(cachePath, "   \n", "utf8");
		expect(readPreviousXMLCache(cachePath, 300_000)).toStrictEqual({ "parsed": undefined, "isRecent": false });
	});

	test("returns undefined and isRecent=false when XML lacks AIRPORT_STATUS_INFORMATION", () => {
		const cachePath = path.join(tempDir, "previous.xml");
		fs.writeFileSync(cachePath, "<html><body>Error</body></html>", "utf8");
		expect(readPreviousXMLCache(cachePath, 300_000)).toStrictEqual({ "parsed": undefined, "isRecent": false });
	});

	test("returns parsed XML and isRecent=true when file mtime is within maxAgeMs", () => {
		const cachePath = path.join(tempDir, "previous.xml");
		fs.writeFileSync(cachePath, "<AIRPORT_STATUS_INFORMATION><Update_Time>Thu, 01 Jan 2026 00:00:00 GMT</Update_Time></AIRPORT_STATUS_INFORMATION>", "utf8");
		const mtimeMs = fs.statSync(cachePath).mtimeMs;

		const result = readPreviousXMLCache(cachePath, 300_000, mtimeMs + 30_000);
		expect(result.isRecent).toBe(true);
		expect(result.parsed?.AIRPORT_STATUS_INFORMATION).toBeDefined();
	});

	test("returns parsed XML and isRecent=true right at maxAgeMs boundary", () => {
		const cachePath = path.join(tempDir, "previous.xml");
		fs.writeFileSync(cachePath, "<AIRPORT_STATUS_INFORMATION><Update_Time>Thu, 01 Jan 2026 00:00:00 GMT</Update_Time></AIRPORT_STATUS_INFORMATION>", "utf8");
		const mtimeMs = fs.statSync(cachePath).mtimeMs;

		const result = readPreviousXMLCache(cachePath, 300_000, mtimeMs + 300_000);
		expect(result.isRecent).toBe(true);
		expect(result.parsed?.AIRPORT_STATUS_INFORMATION).toBeDefined();
	});

	test("returns parsed XML and isRecent=false when file mtime is older than maxAgeMs", () => {
		const cachePath = path.join(tempDir, "previous.xml");
		fs.writeFileSync(cachePath, "<AIRPORT_STATUS_INFORMATION><Update_Time>Thu, 01 Jan 2026 00:00:00 GMT</Update_Time></AIRPORT_STATUS_INFORMATION>", "utf8");
		const mtimeMs = fs.statSync(cachePath).mtimeMs;

		const result = readPreviousXMLCache(cachePath, 300_000, mtimeMs + 300_001);
		expect(result.isRecent).toBe(false);
		expect(result.parsed?.AIRPORT_STATUS_INFORMATION).toBeDefined();
	});
});

describe("shouldProcessRun", () => {
	test("processes first run in production when recent cache exists", () => {
		expect(shouldProcessRun(true, "production", true)).toBe(true);
	});

	test("skips first run in production when recent cache is unavailable", () => {
		expect(shouldProcessRun(true, "production", false)).toBe(false);
	});

	test("always processes subsequent runs in production", () => {
		expect(shouldProcessRun(false, "production", false)).toBe(true);
		expect(shouldProcessRun(false, "production", true)).toBe(true);
	});

	test("always processes runs outside production", () => {
		expect(shouldProcessRun(true, "development", false)).toBe(true);
		expect(shouldProcessRun(true, undefined, false)).toBe(true);
	});
});

describe("restart resilience diff integration", () => {
	let tempDir: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "airportstatusbot-restart-test-"));
	});

	afterEach(() => {
		fs.rmSync(tempDir, { "recursive": true, "force": true });
	});

	test("detects new delay added during brief restart without duplicating existing delay", () => {
		const previousPath = path.join(tempDir, "previous.xml");
		const previousXML = `
			<AIRPORT_STATUS_INFORMATION>
				<Delay_type>
					<Name>General Arrival/Departure Delay Info</Name>
					<Arrival_Departure_Delay_List>
						<Delay>
							<ARPT>AAA</ARPT>
							<Reason>TM Initiatives:MIT:VOL</Reason>
							<Arrival_Departure Type="Departure">
								<Min>16 minutes</Min>
								<Max>30 minutes</Max>
								<Trend>Increasing</Trend>
							</Arrival_Departure>
						</Delay>
					</Arrival_Departure_Delay_List>
				</Delay_type>
			</AIRPORT_STATUS_INFORMATION>
		`;
		const currentXML = `
			<AIRPORT_STATUS_INFORMATION>
				<Delay_type>
					<Name>General Arrival/Departure Delay Info</Name>
					<Arrival_Departure_Delay_List>
						<Delay>
							<ARPT>AAA</ARPT>
							<Reason>TM Initiatives:MIT:VOL</Reason>
							<Arrival_Departure Type="Departure">
								<Min>16 minutes</Min>
								<Max>30 minutes</Max>
								<Trend>Increasing</Trend>
							</Arrival_Departure>
						</Delay>
						<Delay>
							<ARPT>AAB</ARPT>
							<Reason>WX:Wind</Reason>
							<Arrival_Departure Type="Arrival">
								<Min>16 minutes</Min>
								<Max>30 minutes</Max>
								<Trend>Increasing</Trend>
							</Arrival_Departure>
						</Delay>
					</Arrival_Departure_Delay_List>
				</Delay_type>
			</AIRPORT_STATUS_INFORMATION>
		`;

		fs.writeFileSync(previousPath, previousXML, "utf8");
		const mtimeMs = fs.statSync(previousPath).mtimeMs;

		const { parsed: previous, isRecent } = readPreviousXMLCache(previousPath, getMaxPreviousCacheAgeMs(60), mtimeMs + 15_000);
		expect(shouldProcessRun(true, "production", isRecent)).toBe(true);

		const current = new XMLParser({ "ignoreAttributes": false }).parse(currentXML);
		const ourAirports = new OurAirportsDataManager("Test");
		const naturalEarth = new NaturalEarthDataManager("Test");

		const currentDelays = (current.AIRPORT_STATUS_INFORMATION.Delay_type ? [current.AIRPORT_STATUS_INFORMATION.Delay_type] : [])
			.flatMap((d) => Status.fromRaw(d, ourAirports, naturalEarth))
			.filter((d): d is Status => Boolean(d && d.isValid));
		const previousDelays = (previous?.AIRPORT_STATUS_INFORMATION?.Delay_type ? [previous.AIRPORT_STATUS_INFORMATION.Delay_type] : [])
			.flatMap((d) => Status.fromRaw(d, ourAirports, naturalEarth))
			.filter((d): d is Status => Boolean(d && d.isValid));

		const newDelays = currentDelays.filter((delay) => !previousDelays.some((prev) => prev.comparisonHash === delay.comparisonHash));
		expect(newDelays).toHaveLength(1);
		expect(newDelays[0].airportCode).toBe("AAB");
	});
});
