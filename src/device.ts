import { Platform } from 'obsidian';

/** Used in conflict file names when the user hasn't named this device. */
export function defaultDeviceName(): string {
	if (Platform.isIosApp) return Platform.isTablet ? 'iPad' : 'iPhone';
	if (Platform.isAndroidApp) return 'Android';
	if (Platform.isMacOS) return 'Mac';
	if (Platform.isWin) return 'Windows';
	return 'Desktop';
}
