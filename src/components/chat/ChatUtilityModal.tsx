import React, { useRef, useState, useEffect } from 'react';
import {
  MapPin,
  Clock,
  Check,
  RotateCcw,
  Trash2,
  Search,
  LocateFixed,
  Loader2,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { TAMI_STICKERS } from '@/src/components/chat/stickerData';
import { TamiStickerArtwork } from '@/src/components/chat/TamiStickerArt';
import { OsmMapView } from '@/src/components/map/OsmMapView';
import { reverseGeocodeCoords } from '@/src/lib/device/deviceTrackingService';
import { getPersistentDeviceId } from '@/src/lib/device/deviceId';

export type UtilityModalType =
  | 'location'
  | 'reminder'
  | 'font'
  | 'gif'
  | 'drawing'
  | 'contact'
  | 'product'
  | null;

interface ChatUtilityModalProps {
  type: UtilityModalType;
  onClose: () => void;
  onSendLocation: (loc: {
    lat: number;
    lng: number;
    address: string;
    title?: string;
    accuracy?: number;
    updatedAtMs?: number;
    deviceId?: string;
  }) => void;
  onSendReminder: (rem: { title: string; remindAtMs: number; repeatMode: string }) => void;
  onSendFontText: (text: string, fontStyle: string) => void;
  onSendGif: (url: string, name: string) => void;
  onSendDrawing: (blob: Blob) => void;
  onSendContact: (contact: { name: string; username: string; email?: string }) => void;
  onSendProduct: (product: { title: string; price: string; description?: string }) => void;
  currentUser: { name: string; username: string; email?: string };
}

const FONT_STYLES = [
  { id: 'default', name: 'Mặc định', className: 'font-sans' },
  { id: 'Hello', name: 'Script', className: 'font-serif italic' },
  { id: 'Young', name: 'Nổi bật', className: 'font-bold tracking-wide' },
  { id: 'School', name: 'Mono', className: 'font-mono' },
  { id: 'Pangolin', name: 'Thư giãn', className: 'tracking-wider' },
  { id: 'Pixel', name: 'Retro', className: 'font-mono uppercase tracking-widest' },
  { id: 'Vintage', name: 'Cổ điển', className: 'font-serif tracking-widest' },
  { id: 'Terminal', name: 'Kỹ thuật', className: 'font-mono text-emerald-400' },
  { id: 'Notes', name: 'Ghi chú', className: 'italic font-serif' },
  { id: 'Elegant', name: 'Trang trọng', className: 'font-serif tracking-widest uppercase' },
];

export function ChatUtilityModal({
  type,
  onClose,
  onSendLocation,
  onSendReminder,
  onSendFontText,
  onSendGif,
  onSendDrawing,
  onSendContact,
  onSendProduct,
  currentUser,
}: ChatUtilityModalProps) {
  // Real Geolocation & OpenStreetMap Entry state
  const [locLoading, setLocLoading] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [locCoords, setLocCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [locTitle, setLocTitle] = useState('');
  const [locAddress, setLocAddress] = useState('');

  // Reminder state
  const [remTitle, setRemTitle] = useState('');
  const [remTime, setRemTime] = useState('06:25');
  const [remRepeat, setRemRepeat] = useState('Hàng tuần');
  const [repeatModalOpen, setRepeatModalOpen] = useState(false);

  // Font state
  const [fontText, setFontText] = useState('');
  const [selectedFont, setSelectedFont] = useState('Hello');

  // Sticker/Reaction filter state (local Tami artwork only — zero mock URLs)
  const [stickerSearch, setStickerSearch] = useState('');

  // Product state
  const [productTitle, setProductTitle] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [productDesc, setProductDesc] = useState('');

  // Drawing state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drawingColor, setDrawingColor] = useState('#22C55E');
  const [brushSize] = useState(3);
  const [isDrawing, setIsDrawing] = useState(false);
  const [undoStack, setUndoStack] = useState<ImageData[]>([]);

  const handleRequestDeviceLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocError('Trình duyệt không hỗ trợ định vị GPS. Vui lòng chạm trực tiếp lên bản đồ hoặc nhập địa chỉ.');
      return;
    }
    setLocLoading(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy || 20);
        setLocCoords({ lat, lng, accuracy });
        if (!locTitle.trim()) setLocTitle('Vị trí hiện tại');
        const resolvedAddr = await reverseGeocodeCoords(lat, lng);
        setLocAddress(resolvedAddr);
        setLocLoading(false);
      },
      (err) => {
        setLocLoading(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocError('Quyền truy cập vị trí bị từ chối. Bạn có thể chạm lên bản đồ OpenStreetMap để chọn vị trí.');
        } else {
          setLocError('Không thể xác định tọa độ GPS lúc này. Bạn có thể chạm lên bản đồ để chọn.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  useEffect(() => {
    if (type === 'location' && !locCoords) {
      handleRequestDeviceLocation();
    }
    if (type === 'drawing' && canvasRef.current) {
      const canvas = canvasRef.current;
      canvas.width = canvas.parentElement?.clientWidth || 360;
      canvas.height = 300;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#111318';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
    }
  }, [type]);

  const handlePickMapPoint = async (lat: number, lng: number) => {
    setLocCoords({ lat, lng });
    setLocError(null);
    if (!locTitle.trim()) setLocTitle('Vị trí đã chọn');
    const addr = await reverseGeocodeCoords(lat, lng);
    setLocAddress(addr);
  };

  if (!type) return null;

  const startDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    setIsDrawing(true);
    setUndoStack((prev) => [...prev.slice(-10), ctx.getImageData(0, 0, canvas.width, canvas.height)]);
    const rect = canvas.getBoundingClientRect();
    const x = 'touches' in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left;
    const y = 'touches' in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = drawingColor;
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = 'touches' in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left;
    const y = 'touches' in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top;
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDraw = () => {
    setIsDrawing(false);
  };

  const handleUndo = () => {
    const canvas = canvasRef.current;
    if (!canvas || undoStack.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const last = undoStack[undoStack.length - 1];
    ctx.putImageData(last, 0, 0);
    setUndoStack((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#111318';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  const canSendLocation = Boolean(locCoords || locAddress.trim());

  return (
    <Modal
      open={Boolean(type)}
      onClose={onClose}
      darkSurface
      title={
        type === 'location'
          ? 'Chia sẻ vị trí'
          : type === 'reminder'
            ? 'Thêm nhắc hẹn'
            : type === 'font'
              ? 'Tin nhắn định dạng'
              : type === 'gif'
                ? 'Chọn nhãn dán Tami'
                : type === 'drawing'
                  ? 'Bảng vẽ nhanh'
                  : type === 'contact'
                    ? 'Chia sẻ danh thiếp'
                    : 'Chia sẻ thông tin sản phẩm'
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {/* 1. Real OpenStreetMap Geolocation & Manual Entry */}
        {type === 'location' && (
          <div className="space-y-3">
            <OsmMapView
              center={locCoords ? [locCoords.lat, locCoords.lng] : [10.776889, 106.700806]}
              zoom={locCoords ? 16 : 13}
              interactivePick
              onPickLocation={(lat, lng) => void handlePickMapPoint(lat, lng)}
              markers={
                locCoords
                  ? [
                      {
                        id: 'picked-loc',
                        lat: locCoords.lat,
                        lng: locCoords.lng,
                        accuracy: locCoords.accuracy,
                        title: locTitle.trim() || 'Vị trí sẽ gửi',
                        subtitle: locAddress.trim() || undefined,
                        isCurrentDevice: true,
                        isOnline: true,
                      },
                    ]
                  : []
              }
              selectedMarkerId={locCoords ? 'picked-loc' : null}
              heightClass="h-56 sm:h-64"
            />

            <div className="w-full p-3.5 rounded-2xl bg-[#1A1E2B] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-full bg-[#16A34A]/20 border border-[#22C55E]/40 text-[#4ADE80] flex items-center justify-center shrink-0">
                  <MapPin className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#F4F6FB] truncate">
                    {locCoords
                      ? `${locCoords.lat}, ${locCoords.lng}${locCoords.accuracy ? ` (±${locCoords.accuracy}m)` : ''}`
                      : 'Chạm bản đồ hoặc bấm Lấy vị trí hiện tại'}
                  </p>
                  <p className="text-[11px] text-[#8A93A6] truncate">
                    Bản đồ OpenStreetMap theo thời gian thực
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={locLoading}
                onClick={handleRequestDeviceLocation}
                className="min-h-[36px] px-3.5 rounded-xl bg-[#252A3D] hover:bg-[#2F354D] border border-white/[0.1] text-xs font-bold text-white inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 transition-colors"
              >
                {locLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4ADE80]" />
                ) : (
                  <LocateFixed className="w-3.5 h-3.5 text-[#4ADE80]" />
                )}
                <span>{locLoading ? 'Đang định vị...' : 'Lấy GPS hiện tại'}</span>
              </button>
            </div>

            {locError && (
              <p className="text-xs font-semibold text-amber-400 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2">
                {locError}
              </p>
            )}

            <div className="space-y-2.5">
              <div>
                <label className="text-xs font-bold text-[#B8BFD0] block mb-1">
                  Tên địa điểm (tùy chọn)
                </label>
                <input
                  type="text"
                  value={locTitle}
                  onChange={(e) => setLocTitle(e.target.value)}
                  placeholder="Ví dụ: Vị trí hiện tại, Nhà riêng, Văn phòng..."
                  className="w-full px-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] placeholder-[#8A93A6] focus:outline-none focus:border-[#22C55E]"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#B8BFD0] block mb-1">
                  Địa chỉ chi tiết
                </label>
                <input
                  type="text"
                  value={locAddress}
                  onChange={(e) => setLocAddress(e.target.value)}
                  placeholder="Nhập địa chỉ hoặc chạm bản đồ OpenStreetMap..."
                  className="w-full px-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] placeholder-[#8A93A6] focus:outline-none focus:border-[#22C55E]"
                />
              </div>
            </div>

            <GradientButton
              fullWidth
              disabled={!canSendLocation}
              onClick={() => {
                onSendLocation({
                  lat: locCoords?.lat ?? 0,
                  lng: locCoords?.lng ?? 0,
                  address: locAddress.trim() || `${locCoords?.lat}, ${locCoords?.lng}`,
                  title: locTitle.trim() || undefined,
                  accuracy: locCoords?.accuracy,
                  updatedAtMs: Date.now(),
                  deviceId: getPersistentDeviceId(),
                });
                onClose();
              }}
            >
              Gửi vị trí này
            </GradientButton>
          </div>
        )}

        {/* 2. Reminder */}
        {type === 'reminder' && (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-[#B8BFD0] block mb-1">Tiêu đề nhắc hẹn</label>
              <input
                type="text"
                value={remTitle}
                onChange={(e) => setRemTitle(e.target.value)}
                placeholder="Nhập tiêu đề để nhắc hẹn..."
                className="w-full px-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] focus:outline-none focus:border-[#22C55E]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#B8BFD0] block mb-1">Thời gian</label>
                <input
                  type="time"
                  value={remTime}
                  onChange={(e) => setRemTime(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] [color-scheme:dark] focus:outline-none focus:border-[#22C55E]"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#B8BFD0] block mb-1">Lặp lại</label>
                <button
                  type="button"
                  onClick={() => setRepeatModalOpen(!repeatModalOpen)}
                  className="w-full px-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs font-bold text-[#F4F6FB] text-left flex items-center justify-between"
                >
                  <span>{remRepeat}</span>
                  <Clock className="w-3.5 h-3.5 text-[#8A93A6]" />
                </button>
              </div>
            </div>

            {repeatModalOpen && (
              <div className="p-2 rounded-2xl bg-[#1A1E2B] border border-white/[0.08] space-y-1">
                {['Không lặp', 'Hàng ngày', 'Hàng tuần', 'Hàng tháng', 'Hàng năm'].map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      setRemRepeat(opt);
                      setRepeatModalOpen(false);
                    }}
                    className="w-full p-2.5 rounded-xl text-xs font-bold text-left hover:bg-white/[0.08] text-[#F4F6FB] flex items-center justify-between transition-colors"
                  >
                    <span>{opt}</span>
                    {remRepeat === opt && <Check className="w-3.5 h-3.5 text-[#4ADE80]" />}
                  </button>
                ))}
              </div>
            )}

            <GradientButton
              fullWidth
              disabled={!remTitle.trim()}
              onClick={() => {
                const [h, m] = remTime.split(':').map(Number);
                const d = new Date();
                d.setHours(h || 9, m || 0, 0, 0);
                if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
                onSendReminder({
                  title: remTitle.trim(),
                  remindAtMs: d.getTime(),
                  repeatMode: remRepeat,
                });
                onClose();
              }}
            >
              Tạo và gửi nhắc hẹn
            </GradientButton>
          </div>
        )}

        {/* 3. Font Style Text */}
        {type === 'font' && (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-[#B8BFD0] block mb-1">Nội dung văn bản</label>
              <textarea
                rows={3}
                value={fontText}
                onChange={(e) => setFontText(e.target.value)}
                placeholder="Nhập nội dung tin nhắn định dạng..."
                className="w-full p-3 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] focus:outline-none focus:border-[#22C55E]"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-[#B8BFD0] block">Chọn kiểu chữ</label>
              <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                {FONT_STYLES.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSelectedFont(f.id)}
                    className={`p-3 rounded-2xl text-left border transition-colors ${
                      selectedFont === f.id
                        ? 'bg-[#252A3D] border-[#22C55E]'
                        : 'bg-[#1A1E2B] border-white/[0.08] hover:bg-[#222738]'
                    }`}
                  >
                    <p className={`text-xs font-bold text-[#F4F6FB] ${f.className}`}>
                      {fontText.trim() || 'Xin chào Tami Chat'}
                    </p>
                    <p className="text-[10px] text-[#8A93A6] mt-1">{f.name}</p>
                  </button>
                ))}
              </div>
            </div>

            <GradientButton
              fullWidth
              disabled={!fontText.trim()}
              onClick={() => {
                onSendFontText(fontText.trim(), selectedFont);
                onClose();
              }}
            >
              Gửi tin nhắn định dạng
            </GradientButton>
          </div>
        )}

        {/* 4. Local Sticker Art Picker (no external mock GIF URLs) */}
        {type === 'gif' && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8A93A6]" />
              <input
                type="text"
                value={stickerSearch}
                onChange={(e) => setStickerSearch(e.target.value)}
                placeholder="Tìm nhãn dán Tami..."
                className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] focus:outline-none focus:border-[#22C55E]"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
              {TAMI_STICKERS.filter((s) =>
                s.label.toLowerCase().includes(stickerSearch.toLowerCase())
              ).map((stk) => (
                <button
                  key={stk.id}
                  type="button"
                  onClick={() => {
                    onSendGif(stk.id, stk.label);
                    onClose();
                  }}
                  className="rounded-2xl p-3 bg-[#1A1E2B] border border-white/[0.08] hover:border-[#22C55E]/60 hover:bg-[#222738] flex flex-col items-center gap-2 transition-colors"
                >
                  <TamiStickerArtwork stickerId={stk.id} size={48} />
                  <p className="text-xs font-bold text-[#F4F6FB]">{stk.label}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 5. Drawing Pad */}
        {type === 'drawing' && (
          <div className="space-y-3">
            <div className="rounded-2xl overflow-hidden border border-white/[0.1] bg-[#111318]">
              <canvas
                ref={canvasRef}
                onMouseDown={startDraw}
                onMouseMove={draw}
                onMouseUp={stopDraw}
                onMouseLeave={stopDraw}
                onTouchStart={startDraw}
                onTouchMove={draw}
                onTouchEnd={stopDraw}
                className="w-full cursor-crosshair touch-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                {['#22C55E', '#DC2626', '#10b981', '#3b82f6', '#facc15', '#ec4899', '#ffffff'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setDrawingColor(c)}
                    style={{ backgroundColor: c }}
                    className={`w-6 h-6 rounded-full border-2 ${drawingColor === c ? 'border-white scale-110 shadow-md' : 'border-transparent'}`}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button type="button" onClick={handleUndo} title="Hoàn tác" className="p-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-[#F4F6FB]">
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button type="button" onClick={handleClear} title="Xóa tất cả" className="p-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-red-400">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <GradientButton
              fullWidth
              onClick={() => {
                const canvas = canvasRef.current;
                if (!canvas) return;
                canvas.toBlob((blob) => {
                  if (blob) {
                    onSendDrawing(blob);
                    onClose();
                  }
                }, 'image/png');
              }}
            >
              Gửi hình vẽ
            </GradientButton>
          </div>
        )}

        {/* 6. Contact Card */}
        {type === 'contact' && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-[#1A1E2B] border border-white/[0.08] space-y-3 text-center">
              <div className="w-16 h-16 rounded-full tami-gradient text-white flex items-center justify-center text-xl font-bold mx-auto shadow-md">
                {currentUser.name.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#F4F6FB]">{currentUser.name}</h3>
                <p className="text-xs text-[#8A93A6]">@{currentUser.username}</p>
              </div>
            </div>

            <GradientButton
              fullWidth
              onClick={() => {
                onSendContact({
                  name: currentUser.name,
                  username: currentUser.username,
                  email: currentUser.email,
                });
                onClose();
              }}
            >
              Chia sẻ danh thiếp này
            </GradientButton>
          </div>
        )}

        {/* 7. Product Card */}
        {type === 'product' && (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-[#B8BFD0] block mb-1">Tên sản phẩm</label>
              <input
                type="text"
                value={productTitle}
                onChange={(e) => setProductTitle(e.target.value)}
                placeholder="Nhập tên sản phẩm..."
                className="w-full px-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] focus:outline-none focus:border-[#22C55E]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#B8BFD0] block mb-1">Giá sản phẩm</label>
              <input
                type="text"
                value={productPrice}
                onChange={(e) => setProductPrice(e.target.value)}
                placeholder="Ví dụ: 550.000 đ"
                className="w-full px-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] focus:outline-none focus:border-[#22C55E]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#B8BFD0] block mb-1">Mô tả chi tiết</label>
              <textarea
                rows={2}
                value={productDesc}
                onChange={(e) => setProductDesc(e.target.value)}
                placeholder="Mô tả sản phẩm..."
                className="w-full p-3 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] focus:outline-none focus:border-[#22C55E]"
              />
            </div>

            <GradientButton
              fullWidth
              disabled={!productTitle.trim() || !productPrice.trim()}
              onClick={() => {
                onSendProduct({
                  title: productTitle.trim(),
                  price: productPrice.trim(),
                  description: productDesc.trim(),
                });
                onClose();
              }}
            >
              Gửi sản phẩm
            </GradientButton>
          </div>
        )}
      </div>
    </Modal>
  );
}
