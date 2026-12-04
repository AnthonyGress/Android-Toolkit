import { IpcMainEvent } from 'electron';
import { execPromise } from './executeCmd';
import { ADB_PATH, IS_MAC } from '../constants';

// What adb reports when macOS Local Network privacy blocks the adb server:
// `adb connect` fails with EHOSTUNREACH, `adb pair` cannot open its socket.
const BLOCKED_OUTPUT = /no route to host|unable to start pairing client/i;

// a device connected over wifi, e.g. "192.168.1.5:5555  device" or "adb-xxxx._adb-tls-connect._tcp  device"
const WIRELESS_DEVICE = /^(\S+:\d+|\S+\._tcp\.?)\s+device\s*$/m;

const LOCAL_NETWORK_HINT = 'If the device address is correct, macOS may be blocking Local Network access.\nAllow Android Toolkit in System Settings > Privacy & Security > Local Network, then try again.';

// resolves with the command's output whether it succeeded or failed
const execCapture = async (command: string): Promise<string> => {
    try {
        const { stdout, stderr } = await execPromise(command, { maxBuffer: 1024 * 5000 });
        return `${stdout}${stderr}`.trim();
    } catch (error: any) {
        const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim();
        return output || `Error: ${error.message}`;
    }
};

const looksBlocked = (output: string) => IS_MAC && BLOCKED_OUTPUT.test(output);

/**
 * An adb server that was started before the user allowed Local Network access
 * stays blocked until it is restarted. Restarting drops wifi connections, so it
 * is skipped when a wifi device is connected - that already proves the server
 * can reach the network and the failure is a real one.
 */
const restartAdbServerIfIdle = async () => {
    const devices = await execCapture(`${ADB_PATH}adb devices`);
    if (WIRELESS_DEVICE.test(devices)) return false;

    await execCapture(`${ADB_PATH}adb kill-server`);
    await execCapture(`${ADB_PATH}adb start-server`);
    return true;
};

/**
 * Runs an adb connect/pair command. If it fails the way a Local Network block
 * does, restarts the adb server and tries once more before reporting back.
 */
export const runWithLocalNetworkRecovery = async (
    command: string,
    event: IpcMainEvent,
    callbackChannel: string
) => {
    let output = await execCapture(command);
    let restarted = false;

    if (looksBlocked(output)) {
        restarted = await restartAdbServerIfIdle();

        if (restarted) {
            console.log('adb could not reach the device, restarted adb server and retrying');
            output = await execCapture(command);
        }
    }

    // still failing on a fresh server: most likely the permission itself
    event.reply(callbackChannel, restarted && looksBlocked(output) ? `${output}\n\n${LOCAL_NETWORK_HINT}` : output);
};
