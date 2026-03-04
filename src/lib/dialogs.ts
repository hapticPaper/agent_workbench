import { open } from "@tauri-apps/plugin-dialog";

/**
 * Opens a native OS folder picker dialog.
 * Returns the selected path or null if cancelled.
 */
export async function pickFolder(title = "Select Folder"): Promise<string | null> {
  const selected = await open({
    directory: true,
    recursive: true,
    title,
  });
  return selected;
}
