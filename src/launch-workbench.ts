import { startDesk } from './desk.ts';
if (process.connected) process.once('disconnect', () => process.exit(Number(process.exitCode ?? 0)));
startDesk(true);
