/** One program call: the program and its argument list. There is never a shell. */
export interface Command {
  command: string;
  args: string[];
  /** Variables to add to the environment of the program. */
  extraEnv?: Record<string, string>;
}

/** The two texts of a desktop notification. */
export interface DesktopText {
  title: string;
  text: string;
}

/**
 * The AppUserModelID of Windows PowerShell. Windows shows a toast only for an application ID that is registered
 * (a Start menu entry with this ID). The ID of PowerShell is always registered, so the toast is shown.
 * The toast then has the name and the icon of PowerShell.
 */
export const POWERSHELL_APP_ID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

/**
 * The fixed script of the Windows toast. It never has the text of a notification.
 * The texts come from the environment variables `RAILHAND_NOTIFY_TITLE` and `RAILHAND_NOTIFY_TEXT`,
 * and `CreateTextNode` treats them as plain text, never as XML.
 */
export const TOAST_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '$template = [Windows.UI.Notifications.ToastTemplateType]::ToastText02',
  '$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent($template)',
  '$nodes = $xml.GetElementsByTagName("text")',
  '$nodes.Item(0).AppendChild($xml.CreateTextNode($env:RAILHAND_NOTIFY_TITLE)) | Out-Null',
  '$nodes.Item(1).AppendChild($xml.CreateTextNode($env:RAILHAND_NOTIFY_TEXT)) | Out-Null',
  '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("' + POWERSHELL_APP_ID + '").Show($toast)',
].join('\n');

const POWERSHELL = ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command'] as const;

/** The command that shows the notification on the given system (AC-1602.1). */
export function notifyCommand(platform: NodeJS.Platform, message: DesktopText): Command {
  if (platform === 'darwin') {
    return {
      command: 'osascript',
      args: [
        '-e',
        'on run argv',
        '-e',
        'display notification (item 2 of argv) with title (item 1 of argv)',
        '-e',
        'end run',
        message.title,
        message.text,
      ],
    };
  }
  if (platform === 'win32') {
    const [command, ...args] = POWERSHELL;
    return {
      command,
      args: [...args, TOAST_SCRIPT],
      extraEnv: { RAILHAND_NOTIFY_TITLE: message.title, RAILHAND_NOTIFY_TEXT: message.text },
    };
  }
  return { command: 'notify-send', args: [message.title, message.text] };
}

/** A command that only shows that the tool of the system exists. It shows no notification. */
export function probeCommand(platform: NodeJS.Platform): Command {
  if (platform === 'darwin') return { command: 'osascript', args: ['-e', 'return 1'] };
  if (platform === 'win32') {
    const [command, ...args] = POWERSHELL;
    return { command, args: [...args, 'exit 0'] };
  }
  return { command: 'notify-send', args: ['--version'] };
}
