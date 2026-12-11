# NOT RUN. The commands of flyctl that the recipe uses.
fly launch --no-deploy
fly secrets set DATABASE_URL=... BISCUIT_ENCRYPTION_KEY=... BISCUIT_STATE_SECRET=...
fly deploy
fly scale count 1
