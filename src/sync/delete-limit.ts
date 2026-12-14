export interface DeleteLimits {
	/** Ask when more than this percentage of the synced files would be deleted... */
	percent: number;
	/** ...or more than this many files, whatever the percentage. */
	count: number;
}

export const DEFAULT_DELETE_LIMITS: DeleteLimits = { percent: 20, count: 50 };

/** Up to this many deletions never trigger the percentage rule (small vaults). */
const SMALL = 5;

export function needsDeleteConfirmation(
	plan: { deletes: number; synced: number; emptiesASide: boolean },
	limits: DeleteLimits,
): boolean {
	if (plan.deletes === 0) return false;
	if (plan.emptiesASide) return true;
	if (plan.deletes > limits.count) return true;
	return plan.deletes > SMALL && plan.deletes > (plan.synced * limits.percent) / 100;
}
