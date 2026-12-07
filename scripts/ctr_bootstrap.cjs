const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
require('@next/env').loadEnvConfig(process.cwd());
const env = process.env;
const db = new URL(env.DATABASE_URL);
const directories = [env.UPLOADS_DIR, env.IMPORTS_DIR, env.EXPORTS_DIR];
for (const directory of directories) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
fs.mkdirSync(path.join(env.UPLOADS_DIR, '_thumbs'), { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(env.UPLOADS_DIR, '.inkvia-uploads'), 'INKVIA_UPLOADS_V1\n', { mode: 0o600 });
for (const file of [env.INKVIA_RUNTIME_POLICY, env.PASSWORD_CIPHER_KEYRING_FILE]) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
}
const policy = {
    schemaVersion: 1,
    profile: 'production',
    projectRoot: fs.realpathSync(env.APP_ROOT_DIR),
    database: {
        endpointId: `${db.hostname.toLowerCase()}:${db.port || '5432'}`,
        databaseName: decodeURIComponent(db.pathname.slice(1)),
        roleName: decodeURIComponent(db.username),
        instanceId: env.INKVIA_DB_INSTANCE_ID,
    },
    writableRoots: directories.map(directory => fs.realpathSync(directory)),
    networkMode: 'production',
    allowedTestOrigins: [],
};
fs.writeFileSync(env.INKVIA_RUNTIME_POLICY, JSON.stringify(policy, null, 2) + '\n', { mode: 0o600 });
try {
    fs.writeFileSync(env.PASSWORD_CIPHER_KEYRING_FILE, JSON.stringify({
        [env.PASSWORD_CIPHER_ACTIVE_KEY_ID]: randomBytes(32).toString('base64'),
    }) + '\n', { mode: 0o600, flag: 'wx' });
} catch (error) {
    if (error.code !== 'EEXIST') throw error;
}