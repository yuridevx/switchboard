// Когда соединение пора проверить, не дожидаясь его такта: сеть вернулась либо страницу снова видно — после сна компьютера её
// соединения мертвы, а закрытия никто не прислал.
export function onWake(run: () => void): () => void {
  const seen = () => document.visibilityState === "visible" && run();
  window.addEventListener("online", run);
  document.addEventListener("visibilitychange", seen);
  return () => (window.removeEventListener("online", run), document.removeEventListener("visibilitychange", seen));
}
