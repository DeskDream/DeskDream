/**
 * 壁纸播放器页（static / video）：static 渲染单张图片，video 静音循环播放，
 * 均铺满全屏；web 类型不经过此页 —— 主进程直接加载壁纸包入口页（first-class 文档）。
 */

const params = new URLSearchParams(window.location.search)
const id = params.get('id') ?? ''
const entry = params.get('entry') ?? ''
const kind = params.get('kind') ?? 'video'

export default function Wallpaper(): React.JSX.Element {
  const src = id && entry ? `dd-wallpaper://wp/${encodeURIComponent(id)}/${encodeURIComponent(entry)}` : ''
  return (
    <div className="wallpaper-root">
      {!src ? (
        <div className="wallpaper-error">壁纸加载失败</div>
      ) : kind === 'static' ? (
        <img className="wallpaper-image" src={src} alt="" draggable={false} />
      ) : (
        <video className="wallpaper-video" src={src} autoPlay loop muted playsInline />
      )}
    </div>
  )
}
