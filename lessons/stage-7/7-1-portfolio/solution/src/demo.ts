import { formatRecording } from './evidence.ts';
import { portfolio } from './index.ts';
import { renderPage, renderRoute } from './report.ts';

const liveCommand = 'python3 lessons/stage-7/7-1-portfolio/examples/capture.py';

if (process.argv.includes('--page')) {
  console.log(renderPage(portfolio, true));
} else {
  console.log('第 1 幕 · 一页项目说明\n\n' + renderPage(portfolio));
  console.log(
    '\n第 2 幕 · 实时路线\n' +
      `仓库根目录：${liveCommand}\n` +
      '脚本一次发完六条请求。按下面的顺序，在输出的 JSON 中按编号打开对应请求与完整响应。\n' +
      renderRoute(portfolio.live),
  );
  console.log(
    '\n第 3 幕 · 服务起不来时，播放已录制的课堂记录\n' +
      '此刻只回看记录，跳过现场服务可用性的判断。\n' +
      '用清单里的编号在本幕末尾找完整请求与响应。\n' +
      renderRoute(portfolio.fallback),
  );
  if (portfolio.fallback.length > 0) {
    console.log('\n完整课堂 HTTP 记录（JSON）\n' + formatRecording(portfolio.fallback));
  }
}
