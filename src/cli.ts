/**
 * Maintenance CLI (run on the Pi):
 *   npm run cli -- create-user <username> <password> [admin|viewer]
 *   npm run cli -- reset-password <username> <newPassword>
 *   npm run cli -- list-users
 *   npm run cli -- write-mediamtx        # regenerate data/mediamtx.yml from settings
 *   npm run cli -- show-settings
 */
import { createUser, listUsers, setPassword } from './users.js';
import { getSettings } from './settings.js';
import { writeMediamtxConfig } from './mediamtx/config.js';
import { config } from './config.js';

const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case 'create-user': {
    const [username, password, role] = args;
    if (!username || !password) throw new Error('usage: create-user <username> <password> [admin|viewer]');
    createUser(username, password, role === 'viewer' ? 'viewer' : 'admin');
    console.log(`created ${username}`);
    break;
  }
  case 'reset-password': {
    const [username, password] = args;
    if (!username || !password) throw new Error('usage: reset-password <username> <newPassword>');
    setPassword(username, password);
    console.log(`password updated for ${username}`);
    break;
  }
  case 'list-users':
    console.table(listUsers());
    break;
  case 'write-mediamtx':
    writeMediamtxConfig(getSettings());
    console.log(`wrote ${config.mediamtxConfigFile}`);
    break;
  case 'show-settings':
    console.log(JSON.stringify(getSettings(), null, 2));
    break;
  default:
    console.log('commands: create-user, reset-password, list-users, write-mediamtx, show-settings');
    process.exit(cmd ? 1 : 0);
}
setTimeout(() => process.exit(0), 200);
