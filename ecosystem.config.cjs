// pm2 process definition. Start with: pm2 start ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: 'gellsoft-api',
      script: 'src/server.js',
      cwd: '/opt/GellSoft-API',
      // Config comes from .env (mode 600, owned by gellsoftapi).
      node_args: '--env-file=/opt/GellSoft-API/.env',
      // pm2 runs as root on the VPS; drop privileges so the API doesn't.
      uid: 'gellsoftapi',
      gid: 'gellsoftapi',
      autorestart: true,
      max_memory_restart: '300M',
      kill_timeout: 5000,
    },
  ],
};
