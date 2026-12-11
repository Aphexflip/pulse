// Windows looks in the current folder before PATH when a program is started by bare name. The current folder here is
// whatever project the user opened, which may be one they downloaded, so Windows' own tools get their full paths.
import path from 'node:path';

const PLACES = { where: 'where.exe', netstat: 'netstat.exe', cmd: 'cmd.exe', powershell: 'WindowsPowerShell/v1.0/powershell.exe' };

export function systemExe(name, env = process.env) {
  return path.join(env.SystemRoot || env.windir || 'C:/Windows', 'System32', PLACES[name]);
}
