import {
	arr,
	bool,
	EpochMs,
	method,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { googleQuotaPlugin } from "./plugin.ts";

export const TrackStatus = oneOf("ready", "missing", "error");
export type TrackStatus = Static<typeof TrackStatus>;

export const UltraModelUsage = obj({
	modelId: str(),
	usedPercentage: num(),
});
export type UltraModelUsage = Static<typeof UltraModelUsage>;

export const GoogleUltraQuota = obj({
	status: TrackStatus,
	providerName: opt(str()),
	remainingPercentage: opt(num()),
	resetTime: opt(str()),
	modelUsages: arr(UltraModelUsage),
	message: opt(str()),
	fetchedAt: EpochMs,
});
export type GoogleUltraQuota = Static<typeof GoogleUltraQuota>;

export const AgyBucket = obj({
	id: str(),
	name: str(),
	window: str(),
	remainingPercentage: num(),
	disabled: opt(bool()),
	resetTime: opt(str()),
});
export type AgyBucket = Static<typeof AgyBucket>;

export const AgyGroup = obj({
	name: str(),
	description: opt(str()),
	buckets: arr(AgyBucket),
});
export type AgyGroup = Static<typeof AgyGroup>;

export const AgyQuota = obj({
	status: TrackStatus,
	groups: arr(AgyGroup),
	message: opt(str()),
	fetchedAt: EpochMs,
});
export type AgyQuota = Static<typeof AgyQuota>;

export const QuotaSnapshot = obj({
	ultra: GoogleUltraQuota,
	agy: AgyQuota,
	fetchedAt: EpochMs,
});
export type QuotaSnapshot = Static<typeof QuotaSnapshot>;

export const GoogleQuotaApi = googleQuotaPlugin.remote("quotas", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		snapshot: method(obj({ force: opt(bool()) }), QuotaSnapshot),
	},
});
