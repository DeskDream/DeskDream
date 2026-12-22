/**
 * 统一 SVG 图标库：全部线性图标（stroke=currentColor），任何主题下自动换色。
 * 全应用禁用 emoji 表情，图标一律从这里取。
 */

interface IconProps {
  size?: number
  className?: string
}

function Svg({
  size = 16,
  className,
  children,
  filled
}: IconProps & { children: React.ReactNode; filled?: boolean }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {children}
    </svg>
  )
}

/** 键盘（快捷键） */
export function IconKeyboard(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01" />
      <path d="M9 14h6" />
    </Svg>
  )
}

/** 关闭 ✕ */
export function IconClose(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Svg>
  )
}

/** 锁（固定位置） */
export function IconLock({ filled, ...p }: IconProps & { filled?: boolean }): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="4" y="11" width="16" height="9" rx="2" fill={filled ? 'currentColor' : 'none'} />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  )
}

/** 图钉（置顶显示）：默认描边，filled=true 实心（已置顶态） */
export function IconPin({ size, className, filled }: IconProps & { filled?: boolean }): React.JSX.Element {
  return (
    <Svg size={size} className={className} filled={filled}>
      <g transform="rotate(45 12 12)">
        {/* 针：实心态显式描边（Svg 的 filled 会关掉全局 stroke） */}
        <line
          x1="12"
          y1="16.5"
          x2="12"
          y2="21.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path d="M6.5 16h11v-1.4a2 2 0 0 0-1.1-1.79l-1.29-.65a2 2 0 0 1-1.11-1.79V6h1a2 2 0 0 0 0-4h-4a2 2 0 0 0 0 4h1v5.37a2 2 0 0 1-1.11 1.79l-1.29.65a2 2 0 0 0-1.1 1.79Z" />
      </g>
    </Svg>
  )
}

/** 对勾 ✓ */
export function IconCheck(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  )
}

/** 滑杆（部件设置入口） */
export function IconSliders(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4 6h7M15 6h5M4 12h3M11 12h9M4 18h7M15 18h5" />
      <circle cx="13" cy="6" r="2.2" />
      <circle cx="9" cy="12" r="2.2" />
      <circle cx="13" cy="18" r="2.2" />
    </Svg>
  )
}

/** 编辑（铅笔） */
export function IconEdit(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </Svg>
  )
}

/** 地球（网页条目缺省图标） */
export function IconGlobe(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z" />
    </Svg>
  )
}

/** 定位点（城市定位 / 切换城市） */
export function IconMapPin(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </Svg>
  )
}

/** 刷新（天气立即刷新） */
export function IconRefresh(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </Svg>
  )
}

/** Dock 栏（底部一行应用圆点） */
export function IconDock(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <circle cx="5.5" cy="14" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="14" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="14" r="1.9" fill="currentColor" stroke="none" />
      <path d="M2.5 20.5h19" />
    </Svg>
  )
}

/** 启动台（2×2 应用网格） */
export function IconLaunchpad(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
    </Svg>
  )
}

/** 显示器（桌面层） */
export function IconMonitor(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="2.5" y="3.5" width="19" height="13" rx="2.5" />
      <path d="M8.5 20.5h7" />
      <path d="M12 16.5v4" />
    </Svg>
  )
}

/** 桌面图标（显示器里的图标网格） */
export function IconDesktopIcons(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="2.5" y="3.5" width="19" height="13" rx="2.5" />
      <path d="M8.5 20.5h7" />
      <path d="M12 16.5v4" />
      <rect x="6" y="6.5" width="4.2" height="3.6" rx="1" />
      <rect x="13.8" y="6.5" width="4.2" height="3.6" rx="1" />
      <rect x="6" y="11.4" width="4.2" height="3.6" rx="1" />
      <rect x="13.8" y="11.4" width="4.2" height="3.6" rx="1" />
    </Svg>
  )
}

/** 任务栏（显示器底部条） */
export function IconTaskbar(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="2.5" y="3.5" width="19" height="13" rx="2.5" />
      <path d="M2.5 12h19" />
      <circle cx="6.2" cy="14.3" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="9.4" cy="14.3" r="0.9" fill="currentColor" stroke="none" />
      <path d="M8.5 20.5h7" />
      <path d="M12 16.5v4" />
    </Svg>
  )
}

/** 猫（桌宠） */
export function IconCat(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.43-2.42 1-3.44 0 0-1.82-6.42-.42-7 1.39-.58 4.64.26 6.42 2.26A9.01 9.01 0 0 1 12 5Z" />
      <path d="M8 14v.5" />
      <path d="M16 14v.5" />
      <path d="M11.25 16.25h1.5L12 17l-.75-.75Z" />
    </Svg>
  )
}

/** 购物袋（应用商店） */
export function IconStore(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
      <path d="M3 6h18" />
      <path d="M16 10a4 4 0 0 1-8 0" />
    </Svg>
  )
}

/** 九宫格（应用条目缺省图标） */
export function IconGrid(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p} filled>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </Svg>
  )
}

/** 拼图块（小部件） */
export function IconPuzzle(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M19.4 14a1.7 1.7 0 0 0 0-4h-1.9V7a2 2 0 0 0-2-2h-3V3.1a1.7 1.7 0 0 0-4 0V5h-3a2 2 0 0 0-2 2v3.1h1.9a1.7 1.7 0 1 1 0 4H3.5V17a2 2 0 0 0 2 2h3v1.9a1.7 1.7 0 0 0 4 0V19h3a2 2 0 0 0 2-2v-3Z" />
    </Svg>
  )
}

/** 爪印（桌宠） */
export function IconPaw(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p} filled>
      <ellipse cx="6.5" cy="8.5" rx="1.9" ry="2.5" />
      <ellipse cx="10.5" cy="5.5" rx="2" ry="2.6" />
      <ellipse cx="15" cy="6" rx="2" ry="2.6" />
      <ellipse cx="18.6" cy="9.5" rx="1.9" ry="2.4" />
      <path d="M12.8 11.6c2.9 0 6 2.3 6 5.2 0 2.1-1.7 3.4-3.6 3.1-1-.2-1.7-.6-2.5-.6s-1.4.4-2.4.6c-2 .3-3.8-1-3.8-3.1 0-2.9 3.3-5.2 6.3-5.2Z" />
    </Svg>
  )
}

/** 日历 */
export function IconCalendar(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="3" y="4.5" width="18" height="17" rx="3" />
      <path d="M8 2.5v4" />
      <path d="M16 2.5v4" />
      <path d="M3 10h18" />
    </Svg>
  )
}

/** 便签/备忘录 */
export function IconNote(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M15.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9l5-5V5a2 2 0 0 0-2-2Z" />
      <path d="M15 21v-5h5" />
      <path d="M8 9h8" />
      <path d="M8 13h5" />
    </Svg>
  )
}

/** 调色盘 */
export function IconPalette(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 21a9 9 0 1 1 9-9c0 2.5-1.5 3.5-3 3.5h-2a2.5 2.5 0 0 0-2 4c.5.7.2 1.5-2 1.5Z" />
      <circle cx="7.5" cy="11" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="10" cy="7" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="14.8" cy="7" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="17.2" cy="11" r="1.3" fill="currentColor" stroke="none" />
    </Svg>
  )
}

/** 星光 */
export function IconSparkle(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p} filled>
      <path d="M12 2.5 14 9l6.5 2-6.5 2-2 6.5-2-6.5L3.5 11 10 9Z" />
      <path d="M19 15.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9Z" />
    </Svg>
  )
}

/** 蝴蝶结 */
export function IconRibbon(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="2.2" />
      <path d="M10.2 10.6 4 5.5v13l6.2-5.1" />
      <path d="m13.8 10.6 6.2-5.1v13l-6.2-5.1" />
    </Svg>
  )
}

/** 加号（添加） */
export function IconPlus(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Svg>
  )
}

/** 文件夹 */
export function IconFolder(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </Svg>
  )
}

/** 导入（箭头落进盒子，杆与箭尖相连） */
export function IconImport(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 3v13" />
      <path d="m8 9 4 4 4-4" />
      <path d="M4 15v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3" />
    </Svg>
  )
}

/** 导出（从盒子发出） */
export function IconExport(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 15V4" />
      <path d="m8 8 4-4 4 4" />
      <path d="M4 15v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3" />
    </Svg>
  )
}

/** 垃圾桶（拖拽移除目标） */
export function IconTrash(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M3 6h18" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </Svg>
  )
}

/** 星光（Live2D 模型标识） */
export function IconSparkles(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
    </Svg>
  )
}

/** 清单勾选（待办空状态） */
export function IconListCheck(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="m3 7 2 2 4-4" />
      <path d="m3 17 2 2 4-4" />
      <path d="M13 6h8" />
      <path d="M13 12h8" />
      <path d="M13 18h8" />
    </Svg>
  )
}

/** 剪贴板 */
export function IconClipboard(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M9 12h6" />
      <path d="M9 16h6" />
    </Svg>
  )
}

/** 铃铛（通知空状态） */
export function IconBell(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </Svg>
  )
}

/** 沙漏（倒计时空状态） */
export function IconHourglass(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M5 22h14" />
      <path d="M5 2h14" />
      <path d="M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22" />
      <path d="M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4a2 2 0 0 0 .6-1.4V2" />
    </Svg>
  )
}

/** 风（天气风速） */
export function IconWind(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2" />
      <path d="M9.6 4.6A2 2 0 1 1 11 8H2" />
      <path d="M12.6 19.4A2 2 0 1 0 14 16H2" />
    </Svg>
  )
}

/** 水滴（天气湿度） */
export function IconDroplet(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 2.7c3.6 3.9 6 7 6 10.1a6 6 0 0 1-12 0c0-3.1 2.4-6.2 6-10.1Z" />
    </Svg>
  )
}

/** 麦克风（频谱监听） */
export function IconMic(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
      <path d="M12 18.5V22" />
    </Svg>
  )
}

/** 播放 */
export function IconPlay(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M7 4.5v15l12-7.5Z" />
    </Svg>
  )
}

/** 暂停 */
export function IconPause(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M9 4.5v15" />
      <path d="M15 4.5v15" />
    </Svg>
  )
}

/** 上一曲 */
export function IconPrev(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M19 5v14L8 12Z" />
      <path d="M5 5v14" />
    </Svg>
  )
}

/** 下一曲 */
export function IconNext(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M5 5v14l11-7Z" />
      <path d="M19 5v14" />
    </Svg>
  )
}

/** 音符（媒体） */
export function IconMusic(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M9 18V5l10-2v13" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </Svg>
  )
}

/** 音量（喇叭 + 声波） */
export function IconVolume(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" />
      <path d="M15.5 9a4.5 4.5 0 0 1 0 6" />
      <path d="M18 6.5a8 8 0 0 1 0 11" />
    </Svg>
  )
}

/** 静音 */
export function IconVolumeMute(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" />
      <path d="M16 9.5l4.5 5" />
      <path d="M20.5 9.5l-4.5 5" />
    </Svg>
  )
}

/** 活动曲线（CPU / 负载） */
export function IconActivity(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M3 12h4l3-8 4 16 3-8h4" />
    </Svg>
  )
}

/** 下行箭头（网速） */
export function IconArrowDown(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 5v14" />
      <path d="m6 13 6 6 6-6" />
    </Svg>
  )
}

/** 上行箭头（网速） */
export function IconArrowUp(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 19V5" />
      <path d="m6 11 6-6 6 6" />
    </Svg>
  )
}

// ===== 天气状态图标（WMO 代码映射） =====

/** 晴 */
export function IconSun(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.9 4.9 1.4 1.4" />
      <path d="m17.7 17.7 1.4 1.4" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.3 17.7-1.4 1.4" />
      <path d="m19.1 4.9-1.4 1.4" />
    </Svg>
  )
}

/** 多云转晴（太阳 + 云） */
export function IconCloudSun(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M12 2v2" />
      <path d="m4.9 4.9 1.4 1.4" />
      <path d="M20 12h2" />
      <path d="m19.1 4.9-1.4 1.4" />
      <path d="M15.9 12.6A4 4 0 0 0 8 10" />
      <path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z" />
    </Svg>
  )
}

/** 阴 */
export function IconCloud(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z" />
    </Svg>
  )
}

/** 雾 */
export function IconFog(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4.6 15.7A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.1 8.5" />
      <path d="M16 17H7" />
      <path d="M17 21H9" />
    </Svg>
  )
}

/** 雨 */
export function IconRain(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4.6 15.7A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.1 8.5" />
      <path d="M16 14v6" />
      <path d="M8 14v6" />
      <path d="M12 16v6" />
    </Svg>
  )
}

/** 毛毛雨 */
export function IconDrizzle(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4.6 15.7A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.1 8.5" />
      <path d="M8 15v.01" />
      <path d="M8 19v.01" />
      <path d="M12 17v.01" />
      <path d="M12 21v.01" />
      <path d="M16 15v.01" />
      <path d="M16 19v.01" />
    </Svg>
  )
}

/** 雪 */
export function IconSnow(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4.6 15.7A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.1 8.5" />
      <path d="M8 16v4" />
      <path d="m6.6 17.2 2.8 1.6" />
      <path d="m9.4 17.2-2.8 1.6" />
      <path d="M16 16v4" />
      <path d="m14.6 17.2 2.8 1.6" />
      <path d="m17.4 17.2-2.8 1.6" />
    </Svg>
  )
}

/** 雷雨 */
export function IconThunder(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M4.6 15.7A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.1 8.5" />
      <path d="m13 11-2 4h3l-2 5" />
    </Svg>
  )
}

/** 温度计（未知天气兜底） */
export function IconThermo(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M14 4.5a2 2 0 0 0-4 0V14a4 4 0 1 0 4 0Z" />
      <path d="M12 9v6" />
    </Svg>
  )
}

/** 放大镜（搜索） */
export function IconSearch(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </Svg>
  )
}

/** 下箭头（搜索引擎切换，iTab 同款） */
export function IconChevronDown(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  )
}

/** 信息圈（关于页 / 版本信息） */
export function IconInfo(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5" />
      <path d="M12 7.6v.6" />
    </Svg>
  )
}

/** 放大 / 还原（详情面板一键放大） */
export function IconExpand(p: IconProps): React.JSX.Element {
  return (
    <Svg {...p}>
      <path d="M15 3h6v6" />
      <path d="M9 21H3v-6" />
      <path d="M21 3l-7 7" />
      <path d="M3 21l7-7" />
    </Svg>
  )
}
