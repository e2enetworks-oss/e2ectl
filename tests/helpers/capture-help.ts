// Commander prints group help to process.stdout, not to the test runtime.
export async function captureHelp(
  run: () => Promise<unknown>
): Promise<string> {
  let text = '';
  const write = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk) => {
      text += String(chunk);
      return true;
    });
  try {
    await run();
  } finally {
    write.mockRestore();
  }
  return text;
}
