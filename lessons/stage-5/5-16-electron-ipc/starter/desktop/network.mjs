// #region close
/**
 * 工作台页面不直接联网，把它的网络出口关掉。CSP 管不到 WebRTC，所以不能只靠 CSP
 * @param {import('electron').WebContents} contents
 */
export async function closeNetwork(contents) {
  // WebRTC 的 UDP
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  // 其余连接都要经过代理，而这个端口上没有代理在听。<-loopback> 去掉「本机地址不走代理」的默认例外
  await contents.session.setProxy({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:9',
    proxyBypassRules: '<-loopback>',
  });
}
// #endregion close
