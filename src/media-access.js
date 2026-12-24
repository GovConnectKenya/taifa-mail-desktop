'use strict';

// The computer's own privacy switches for the camera, the microphone and screen
// recording: asking for them (macOS), and the words shown when one is off.

const MAC = 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?';
const SETTINGS = {
  darwin: { camera: `${MAC}Privacy_Camera`, microphone: `${MAC}Privacy_Microphone`, screen: `${MAC}Privacy_ScreenCapture` },
  win32: { camera: 'ms-settings:privacy-webcam', microphone: 'ms-settings:privacy-microphone' },
};
const KIND = { video: 'camera', audio: 'microphone' };

// Which of the requested devices the computer keeps from the app. macOS asks the
// person the first time; `refused` is what they turned down just now, which
// needs no message telling them so. Linux has no such switch to read.
async function blockedDevices(mediaTypes, { platform, systemPreferences }) {
  const blocked = [];
  const refused = [];
  if (platform !== 'darwin' && platform !== 'win32') return { blocked, refused };
  for (const type of ['video', 'audio']) {
    if (!mediaTypes.includes(type)) continue;
    const kind = KIND[type];
    const status = systemPreferences.getMediaAccessStatus(kind);
    if (status === 'denied' || status === 'restricted') blocked.push(kind);
    else if (platform === 'darwin' && status === 'not-determined' && !(await systemPreferences.askForMediaAccess(kind))) refused.push(kind);
  }
  return { blocked, refused };
}

// { message, detail, actions: [{ label, url }] }. The last button, "Not now", is
// the caller's.
function blockedMessage(kinds, platform) {
  const mac = platform === 'darwin';
  const urls = SETTINGS[mac ? 'darwin' : 'win32'];
  if (kinds.includes('screen')) {
    return {
      message: 'Your Mac is blocking screen sharing',
      detail: '1. Open System Settings, Privacy & Security, Screen & System Audio Recording.\n2. Turn on Taifa Mail.\n3. Quit Taifa Mail and open it again. Your Mac applies this only after a restart of the app.\n\nYou can stay in the call without sharing.',
      actions: [{ label: 'Open Screen Recording Settings', url: urls.screen }],
    };
  }
  const both = kinds.includes('camera') && kinds.includes('microphone');
  const what = both ? 'camera and microphone' : kinds[0];
  const place = both ? 'Camera, then Microphone' : kinds[0] === 'camera' ? 'Camera' : 'Microphone';
  const join = {
    both: 'You can still join to watch and listen.',
    camera: 'You can still join with sound only: turn on your microphone in the call.',
    microphone: 'You can still join. Others will not hear you until the microphone is allowed.',
  }[both ? 'both' : kinds[0]];
  const steps = mac
    ? `1. Open System Settings, Privacy & Security, ${place}.\n2. Turn on Taifa Mail.\n3. Quit Taifa Mail and open it again.`
    : `1. Open Settings, Privacy & security, ${place}.\n2. Turn on access, and "Let desktop apps access your ${both ? 'camera" and "Let desktop apps access your microphone' : what}".\n3. Join the call again.`;
  return {
    message: `Your ${mac ? 'Mac' : 'computer'} is blocking the ${what}`,
    detail: `${steps}\n\n${join}`,
    actions: kinds.map((k) => ({ label: `Open ${k === 'camera' ? 'Camera' : 'Microphone'} Settings`, url: urls[k] })),
  };
}

module.exports = { SETTINGS, blockedDevices, blockedMessage };
