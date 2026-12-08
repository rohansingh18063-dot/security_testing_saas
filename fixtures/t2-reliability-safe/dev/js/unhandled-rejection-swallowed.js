process.on('unhandledRejection', (reason) => {
  console.error('unhandled', reason);
  process.exit(1);
});
