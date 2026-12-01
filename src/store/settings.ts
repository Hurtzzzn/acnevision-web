import { create } from 'zustand';

const SETTINGS_KEY = 'acnevision.userSettings';

export interface UserSettingsState {
  reminderEnabled: boolean;
  reminderDay: string;
  reminderTime: string;
  photoConsentMode: 'per_photo' | 'always_ask';
  cameraIntroSeen: boolean;
  realtimeAiEnabled: boolean;
  setReminderEnabled: (enabled: boolean) => void;
  setReminderSchedule: (day: string, time: string) => void;
  setPhotoConsentMode: (mode: 'per_photo' | 'always_ask') => void;
  setCameraIntroSeen: (seen: boolean) => void;
  setRealtimeAiEnabled: (enabled: boolean) => void;
}

interface PersistedSettings {
  reminderEnabled: boolean;
  reminderDay: string;
  reminderTime: string;
  photoConsentMode: 'per_photo' | 'always_ask';
  cameraIntroSeen: boolean;
  realtimeAiEnabled: boolean;
}

const DEFAULTS: PersistedSettings = {
  reminderEnabled: true,
  reminderDay: 'Setiap Kamis',
  reminderTime: '08.00',
  photoConsentMode: 'per_photo',
  cameraIntroSeen: false,
  realtimeAiEnabled: true,
};

function readSettings(): PersistedSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<PersistedSettings>) };
  } catch {
    return DEFAULTS;
  }
}

function writeSettings(s: PersistedSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // ignore storage quota errors
  }
}

const initial = readSettings();

const persist = (s: UserSettingsState) => {
  writeSettings({
    reminderEnabled: s.reminderEnabled,
    reminderDay: s.reminderDay,
    reminderTime: s.reminderTime,
    photoConsentMode: s.photoConsentMode,
    cameraIntroSeen: s.cameraIntroSeen,
    realtimeAiEnabled: s.realtimeAiEnabled,
  });
};

export const useSettings = create<UserSettingsState>((set, get) => ({
  ...initial,
  setReminderEnabled: (reminderEnabled) => {
    set({ reminderEnabled });
    persist(get());
  },
  setReminderSchedule: (reminderDay, reminderTime) => {
    set({ reminderDay, reminderTime });
    persist(get());
  },
  setPhotoConsentMode: (photoConsentMode) => {
    set({ photoConsentMode });
    persist(get());
  },
  setCameraIntroSeen: (cameraIntroSeen) => {
    set({ cameraIntroSeen });
    persist(get());
  },
  setRealtimeAiEnabled: (realtimeAiEnabled) => {
    set({ realtimeAiEnabled });
    persist(get());
  },
}));
