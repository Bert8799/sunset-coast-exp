import type { GameSnapshot } from '../types/game';

const ZONE_NAMES: Record<string, string> = {
  decoPromenade: '装饰艺术海滨步道',
  palmRoundabout: '棕榈环岛大道',
  seawallPark: '海堤公园',
  driftArena: '白沙滩漂移区',
};

export interface Hud {
  update(snapshot: GameSnapshot): void;
}

export function createHud(root: HTMLElement): Hud {
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;inset:0;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;color:#fff5e6;';
  holder.innerHTML = `
    <div data-zone style="position:absolute;left:24px;top:22px;padding:10px 16px;border-radius:12px;background:rgba(34,22,38,.58);border:1px solid rgba(255,197,134,.42);box-shadow:0 10px 30px rgba(0,0,0,.18);backdrop-filter:blur(8px);font-size:15px;letter-spacing:.06em;">
      落日海岸 · <span data-zone-name>装饰艺术海滨步道</span>
    </div>
    <div data-cash style="position:absolute;right:22px;top:22px;padding:10px 15px;border-radius:12px;background:rgba(18,30,28,.62);border:1px solid rgba(120,255,218,.42);font-size:18px;font-weight:700;letter-spacing:.06em;color:#caffea;text-align:right;">
      现金 <span data-cash-value>$0</span>
    </div>
    <div data-wanted style="position:absolute;right:22px;top:76px;padding:8px 14px;border-radius:10px;background:rgba(52,12,18,.62);border:1px solid rgba(255,99,99,.55);font-size:13px;color:#ffd9d9;letter-spacing:.08em;">
      通缉 ☆
    </div>
    <div data-mission style="position:absolute;left:50%;top:20px;transform:translateX(-50%);min-width:250px;max-width:44vw;padding:9px 18px;border-radius:12px;background:rgba(18,24,38,.66);border:1px solid rgba(95,250,255,.42);font-size:14px;color:#d7ffff;text-align:center;letter-spacing:.05em;">
      按 G 接取送达任务
    </div>
    <div data-minimap style="position:absolute;right:22px;bottom:22px;width:176px;height:196px;padding:10px;border-radius:16px;background:rgba(12,18,28,.68);border:1px solid rgba(122,238,255,.34);box-shadow:0 10px 40px rgba(0,0,0,.28);">
      <canvas data-minimap-canvas width="176" height="158" style="display:block;width:176px;height:158px;"></canvas>
      <div style="font-size:11px;line-height:16px;color:#aeefff;letter-spacing:.12em;text-align:center;">小地图 · 北 -Z</div>
    </div>
    <div data-help style="position:absolute;left:24px;bottom:22px;max-width:44vw;padding:8px 14px;border-radius:10px;background:rgba(34,22,38,.5);font-size:13px;color:#ffe8c8;letter-spacing:.04em;">
      WASD 移动 · Shift 奔跑 · 沿步道前往海堤与白沙滩
    </div>
    <div data-reticle style="position:absolute;left:50%;top:50%;width:5px;height:5px;margin:-2.5px;border-radius:50%;background:rgba(255,245,220,.8);box-shadow:0 0 8px rgba(255,190,120,.85);"></div>
    <div data-diagnostic style="position:absolute;right:22px;top:128px;padding:8px 13px;border-radius:10px;background:rgba(14,9,24,.78);border:1px solid rgba(120,232,224,.6);font-size:12px;letter-spacing:.05em;color:#bff7f2;display:none;">
      诊断视图 · 1 米网格 · NORTH -Z · SEA +X
    </div>
  `;
  root.appendChild(holder);
  const zoneName = holder.querySelector<HTMLElement>('[data-zone-name]');
  const cashValue = holder.querySelector<HTMLElement>('[data-cash-value]');
  const cash = holder.querySelector<HTMLElement>('[data-cash]');
  const diagnostic = holder.querySelector<HTMLElement>('[data-diagnostic]');
  const help = holder.querySelector<HTMLElement>('[data-help]');
  const wanted = holder.querySelector<HTMLElement>('[data-wanted]');
  const mission = holder.querySelector<HTMLElement>('[data-mission]');
  const minimap = holder.querySelector<HTMLElement>('[data-minimap]');
  const canvas = holder.querySelector<HTMLCanvasElement>('[data-minimap-canvas]');
  const context = canvas?.getContext('2d') ?? null;

  return {
    update(snapshot: GameSnapshot): void {
      if (zoneName) zoneName.textContent = ZONE_NAMES[snapshot.world.activeZone] ?? '落日海岸';
      if (diagnostic) diagnostic.style.display = snapshot.camera.view === 'topdown' ? 'block' : 'none';
      if (help) help.textContent = snapshot.hud.contextText;
      if (cash) cash.style.display = snapshot.hud.cashVisible ? 'block' : 'none';
      if (cashValue) cashValue.textContent = '$' + Math.round(snapshot.mission.cash);
      if (minimap) minimap.style.display = snapshot.hud.minimapVisible ? 'block' : 'none';
      if (wanted) {
        const stars = '★'.repeat(Math.min(5, Math.max(0, snapshot.wanted.level)));
        wanted.textContent = snapshot.wanted.outcome === 'arrested'
          ? '已被逮捕 · 追捕结束'
          : snapshot.wanted.outcome === 'escaped'
            ? '已甩开警方 · 通缉解除'
            : snapshot.wanted.pursuitActive
              ? `通缉 ${stars} · 追捕中`
              : '通缉 ☆ · 暂无追捕';
        wanted.style.display = snapshot.hud.wantedVisible ? 'block' : 'none';
      }
      if (mission) {
        const status = snapshot.mission.status;
        const timer = Math.ceil(snapshot.mission.timer);
        mission.textContent = status === 'active'
          ? `送达任务 · 剩余 ${timer} 秒 · 跟着青色信标`
          : status === 'complete'
            ? '送达完成 · 收到 $350'
            : status === 'failed'
              ? '任务失败 · 按 G 再次接取'
              : snapshot.offer.promptText || '按 G 接取送达任务 · 90 秒内送达';
        mission.style.display = snapshot.hud.missionTimerVisible ? 'block' : 'none';
      }
      if (context && canvas) drawMinimap(context, canvas, snapshot);
    },
  };
}

function drawMinimap(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, snapshot: GameSnapshot): void {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#101827';
  ctx.fillRect(0, 0, w, h);
  const scaleX = w / 190;
  const scaleY = h / 260;
  const px = snapshot.player.pos.x;
  const pz = snapshot.player.pos.z;
  const mapX = (x: number): number => (x + 40) * scaleX;
  const mapZ = (z: number): number => (z + 120) * scaleY;
  ctx.strokeStyle = 'rgba(110,160,170,.24)';
  ctx.lineWidth = 1;
  for (let x = -40; x <= 150; x += 20) {
    ctx.beginPath();
    ctx.moveTo(mapX(x), 0);
    ctx.lineTo(mapX(x), h);
    ctx.stroke();
  }
  for (let z = -120; z <= 120; z += 20) {
    ctx.beginPath();
    ctx.moveTo(0, mapZ(z));
    ctx.lineTo(w, mapZ(z));
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(235,205,166,.3)';
  ctx.fillRect(mapX(40), 0, (150 - 40) * scaleX, h);
  ctx.strokeStyle = 'rgba(108,238,250,.7)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(mapX(0), 0);
  ctx.lineTo(mapX(0), h);
  ctx.moveTo(mapX(17), 0);
  ctx.lineTo(mapX(17), h);
  ctx.stroke();
  ctx.fillStyle = '#ffdc75';
  ctx.beginPath();
  ctx.arc(mapX(px), mapZ(pz), 4, 0, Math.PI * 2);
  ctx.fill();
  if (snapshot.hud.offerOnMinimap) {
    const ox = mapX(snapshot.mission.offerX);
    const oz = mapZ(snapshot.mission.offerZ);
    const pulse = 0.5 + 0.5 * Math.sin(snapshot.frame * 0.22);
    ctx.strokeStyle = `rgba(255,236,70,${0.42 + 0.34 * pulse})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ox, oz, 7 + 3 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#fff36a';
    ctx.beginPath();
    ctx.moveTo(ox, oz - 5.5);
    ctx.lineTo(ox + 5.5, oz);
    ctx.lineTo(ox, oz + 5.5);
    ctx.lineTo(ox - 5.5, oz);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#7a5a00';
    ctx.beginPath();
    ctx.arc(ox, oz, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (snapshot.mission.beaconVisible) {
    const bx = mapX(snapshot.mission.dropoffX);
    const bz = mapZ(snapshot.mission.dropoffZ);
    const pulse = 5 + Math.sin(snapshot.frame * 0.18) * 2.5;
    ctx.strokeStyle = 'rgba(86,250,255,.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(bx, bz, pulse + 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#63fbff';
    ctx.beginPath();
    ctx.arc(bx, bz, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe27d';
    ctx.beginPath();
    ctx.arc(bx, bz, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
