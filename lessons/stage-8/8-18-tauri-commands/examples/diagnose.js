(async () => {
  for (const version of ['2', 1, 2]) {
    const request = { library: 'travel', document: 'expense-policy', version };
    try {
      const { text } = await globalThis.__TAURI__.core.invoke('read_policy', request);
      console.log(JSON.stringify(version), text.trim());
    } catch (error) {
      console.log(JSON.stringify(version), String(error).split('\n')[0]);
    }
  }
})();
