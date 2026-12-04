import { Game } from './game/game.ts';

const app = document.getElementById('app');

if (app) {
  const game = new Game();
  const boot = document.createElement('div');
  boot.style.cssText =
    'position:fixed;inset:0;display:grid;place-items:center;background:#231b22;color:#fff4e6;font:600 18px/1.7 system-ui;letter-spacing:2px;z-index:60;';
  boot.textContent = 'SUNSET COAST · 载入中…';
  app.appendChild(boot);

  void game
    .init(app)
    .then(() => boot.remove())
    .catch((err: unknown) => {
      console.error(err);
      boot.innerHTML = `<div style="text-align:center">启动失败<br><small style="opacity:.7">${String(err)}</small></div>`;
    });
}
