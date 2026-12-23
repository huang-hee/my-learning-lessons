const { listen } = window.__TAURI__.event;
const { BaseDirectory, readTextFile } = window.__TAURI__.fs;

await listen('note-saved', async ({ payload: name }) => {
  document.querySelector('#title').textContent = name;
  try {
    const options = { baseDir: BaseDirectory.AppData };
    document.querySelector('#text').textContent = await readTextFile(`notes/${name}.txt`, options);
  } catch (error) {
    document.querySelector('#text').textContent = String(error);
  }
});
