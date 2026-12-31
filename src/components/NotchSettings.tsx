/**
 * Settings → Notch. Renders one section of the notch settings page; the
 * Lantas settings bar lists every section (see SettingsModal.tsx).
 */
import {
  NotchBoringSettings,
  type NotchSectionId,
} from "./NotchBoringSettings";

export function NotchSettings({ section = "general" }: { section?: NotchSectionId }) {
  return <NotchBoringSettings section={section} />;
}
