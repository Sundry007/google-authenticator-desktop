import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, FlipHorizontal2, RefreshCw, ScanSearch } from 'lucide-react';
import { decodeQrFromImage, fitMax, type RgbaImage } from '../../shared/qrDecodePipeline';
import { decodeCameraFrame } from '../../shared/zxingDecoder';
import { ensureZxingReady } from '../utils/zxingClient';

interface Props {
  /** 识别到验证器二维码文本（otpauth:// 或 otpauth-migration://） */
  onDetected: (text: string) => void;
}

const OTP_RE = /^otpauth(-migration)?:\/\//i;
const LOOP_GAP_MS = 150;
const MAX_SIDE = 2560;

/** 把摄像头异常转为中文排错提示 */
function explain(e: unknown): string {
  const name = (e as DOMException)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return '摄像头权限被拒绝，请在 Windows「设置 → 隐私和安全性 → 相机」中允许桌面应用使用相机';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '没有找到可用的摄像头，请确认已连接并未被禁用';
  if (name === 'NotReadableError') return '摄像头正被其他程序占用（如会议软件），请关闭后点击重试';
  return `无法打开摄像头：${(e as Error)?.message ?? '未知错误'}`;
}

/** 摄像头实时扫码：满分辨率 + ZXing 高精识别；只解码未镜像的原始帧；卸载时立即释放摄像头 */
export function CameraScanner({ onDetected }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const grabRef = useRef<(manual: boolean) => Promise<void>>(async () => undefined);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  // 仅用于下拉框展示当前设备，避免自动选中后重复打开摄像头
  const [activeId, setActiveId] = useState('');
  const [error, setError] = useState('');
  const [mirror, setMirror] = useState(true);
  const [hint, setHint] = useState('');
  const [flash, setFlash] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [resText, setResText] = useState('');
  const [grabbing, setGrabbing] = useState(false);

  const flashOnce = useCallback(() => {
    setFlash(true);
    window.setTimeout(() => setFlash(false), 700);
  }, []);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let frameNo = 0;
    let zxing = false;
    let hintTimer = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const showHint = (text: string, ms = 0) => {
      window.clearTimeout(hintTimer);
      setHint(text);
      if (ms > 0) hintTimer = window.setTimeout(() => setHint(''), ms);
    };

    /** 抓取当前满分辨率帧并识别；manual 为 true 时强制深度识别并给出明确结果 */
    const grab = async (manual: boolean) => {
      const v = videoRef.current;
      if (!v || !ctx || v.readyState < 2 || v.videoWidth === 0) return;
      const k = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
      const w = Math.round(v.videoWidth * k);
      const h = Math.round(v.videoHeight * k);
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(v, 0, 0, w, h); // 始终是未镜像的原始帧
      const data = ctx.getImageData(0, 0, w, h);
      const frame: RgbaImage = { data: data.data, width: w, height: h };
      frameNo++;
      let text: string | null;
      if (zxing) text = await decodeCameraFrame(frame, manual || frameNo % 4 === 0 ? 'deep' : 'fast');
      else text = decodeQrFromImage(fitMax(frame, 960));
      if (stopped) return;
      if (!text) {
        if (manual) showHint('没有检测到二维码：把手机亮度调低到一半防反光，离镜头 15–30 厘米、居中停稳 1 秒再试', 6000);
        return;
      }
      if (!OTP_RE.test(text)) {
        showHint('这不是验证器二维码，请扫描手机上「导出账号」生成的二维码', 4000);
        return;
      }
      if (seenRef.current.has(text)) {
        showHint('这张二维码已经扫过了，请切换到手机上的下一张，或点击下方「导入所选」', 3000);
        return;
      }
      seenRef.current.add(text);
      flashOnce();
      showHint('已识别！如果手机上还有下一张二维码，请直接切换继续扫');
      onDetectedRef.current(text);
    };
    grabRef.current = grab;

    (async () => {
      setError('');
      setReady(false);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: deviceId ? { exact: deviceId } : undefined,
            width: { ideal: 2560 },
            height: { ideal: 1440 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const track = stream.getVideoTracks()[0];
        // 尝试开启连续自动对焦（不支持则静默忽略）
        try {
          const caps = track.getCapabilities?.() as { focusMode?: string[] } | undefined;
          if (caps?.focusMode?.includes('continuous')) {
            await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
          }
        } catch {
          /* 忽略 */
        }
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play().catch(() => undefined);
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
        if (stopped) return;
        setDevices(list);
        if (!deviceId) setActiveId(track.getSettings().deviceId ?? '');
        zxing = await ensureZxingReady();
        if (stopped) return;
        setResText(`${v.videoWidth}×${v.videoHeight} · ${zxing ? 'ZXing 高精扫描' : '基础扫描'}`);
        setReady(true);
        // 串行异步循环：上一帧解码完成后再等待间隔，避免任务堆积阻塞界面
        while (!stopped) {
          await new Promise((r) => window.setTimeout(r, LOOP_GAP_MS));
          if (stopped) break;
          try {
            await grab(false);
          } catch (e) {
            console.error('扫码帧处理失败：', e);
          }
        }
      } catch (e) {
        if (!stopped) setError(explain(e));
      }
    })();

    return () => {
      stopped = true;
      window.clearTimeout(hintTimer);
      stream?.getTracks().forEach((t) => t.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [deviceId, attempt, flashOnce]);

  const manualGrab = async () => {
    setGrabbing(true);
    try {
      await grabRef.current(true);
    } finally {
      setGrabbing(false);
    }
  };

  return (
    <div className="cam">
      <div className={'cam-box' + (flash ? ' flash' : '')}>
        <video ref={videoRef} muted playsInline autoPlay style={{ transform: mirror ? 'scaleX(-1)' : undefined }} />
        {ready && !error && (
          <>
            <span className="corner tl" />
            <span className="corner tr" />
            <span className="corner bl" />
            <span className="corner br" />
            <div className="scan-line" />
            {resText && <span className="cam-chip">{resText}</span>}
          </>
        )}
        {!ready && !error && (
          <div className="cam-overlay">
            <Camera size={28} />
            <div>正在打开摄像头…</div>
          </div>
        )}
        {error && (
          <div className="cam-overlay">
            <div className="error-text" style={{ maxWidth: 300, textAlign: 'center' }}>
              {error}
            </div>
            <button className="btn small" onClick={() => setAttempt((a) => a + 1)}>
              <RefreshCw size={14} /> 重试
            </button>
          </div>
        )}
      </div>
      <div className="row">
        {devices.length > 1 ? (
          <select
            className="select grow"
            value={activeId}
            onChange={(e) => {
              setActiveId(e.target.value);
              setDeviceId(e.target.value);
            }}
          >
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `摄像头 ${i + 1}`}
              </option>
            ))}
          </select>
        ) : (
          <div className="grow hint">{devices[0]?.label || (ready ? '摄像头已就绪' : '')}</div>
        )}
        <button className="btn small" disabled={!ready || grabbing} onClick={() => void manualGrab()} title="对当前画面执行一次深度识别">
          <ScanSearch size={14} /> {grabbing ? '识别中…' : '强力抓拍'}
        </button>
        <button className={'btn small' + (mirror ? ' primary' : '')} onClick={() => setMirror(!mirror)} title="只影响预览画面，不影响识别">
          <FlipHorizontal2 size={14} /> 镜像
        </button>
      </div>
      {hint && <div className="hint">{hint}</div>}
      <div className="notice">
        扫不到？① 手机亮度调到一半（太亮会反光泛白）；② 离镜头 15–30 厘米居中停稳；③ <b>在 Google Authenticator 里一次只选 3–5 个账号导出</b>，二维码更稀疏、更容易扫；④ 或改用「图片导入」。
      </div>
    </div>
  );
}
