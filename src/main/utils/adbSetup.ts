import fs from 'fs';
import path from 'path';
import util from 'node:util';
import { execFile } from 'node:child_process';
import { downloadFile } from './downloadFile';
import { IS_MAC, MAC_DATA_PATH, MAC_PLATFORM_TOOLS_PATH, isDevelopment } from '../constants';

const execFilePromise = util.promisify(execFile);

const PLATFORM_TOOLS_URL = 'https://dl.google.com/android/repository/platform-tools-latest-darwin.zip';
const ADB_BIN = path.join(MAC_PLATFORM_TOOLS_PATH, 'adb');

const adbRuns = async () => {
    if (!fs.existsSync(ADB_BIN)) return false;

    try {
        await execFilePromise(ADB_BIN, ['version']);
        return true;
    } catch (error) {
        console.log(`adb exists but failed to run: ${error}`);
        return false;
    }
};

const installPlatformTools = async () => {
    // staged next to the final location so the rename stays on one volume
    const stagingDir = path.join(MAC_DATA_PATH, 'platform-tools-download');
    const zipPath = path.join(stagingDir, 'platform-tools.zip');

    fs.rmSync(stagingDir, { recursive: true, force: true });
    fs.mkdirSync(stagingDir, { recursive: true });

    try {
        await downloadFile(PLATFORM_TOOLS_URL, zipPath);
        await execFilePromise('/usr/bin/unzip', ['-qo', zipPath, '-d', stagingDir]);
        fs.rmSync(MAC_PLATFORM_TOOLS_PATH, { recursive: true, force: true });
        fs.renameSync(path.join(stagingDir, 'platform-tools'), MAC_PLATFORM_TOOLS_PATH);
    } finally {
        fs.rmSync(stagingDir, { recursive: true, force: true });
    }
};

let pending: Promise<void> | null = null;

/**
 * macOS only: makes sure a runnable adb exists, downloading platform-tools if
 * it is missing or broken. Concurrent callers share one attempt; a failed
 * attempt is retried on the next call.
 */
export const ensureAdb = (notify: (message: string) => void = () => undefined): Promise<void> => {
    if (!IS_MAC || isDevelopment) return Promise.resolve();

    if (!pending) {
        pending = (async () => {
            if (await adbRuns()) return;

            notify('ADB not found, downloading Android platform-tools...');
            await installPlatformTools();

            if (!(await adbRuns())) {
                throw new Error('platform-tools was downloaded but adb could not be run');
            }
            notify('ADB installed');
        })().catch((error) => {
            pending = null;
            throw error;
        });
    }

    return pending;
};
