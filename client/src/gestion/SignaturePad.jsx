import React, { useEffect, useRef } from 'react';

// Zone de signature tracée au doigt ou à la souris (repris de sm-agency-assistant).
// Renvoie l'image (PNG, data URL) à chaque trait, '' une fois effacée.
export default function SignaturePad({ label, value, onChange }) {
  const ref = useRef(null);
  const drawing = useRef(false);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!value) return;
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.src = value;
  }, [value]);

  const point = (e) => {
    const r = ref.current.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * ref.current.width, ((e.clientY - r.top) / r.height) * ref.current.height];
  };
  function down(e) {
    e.preventDefault();
    ref.current.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = ref.current.getContext('2d');
    Object.assign(ctx, { lineWidth: 3, lineCap: 'round', lineJoin: 'round', strokeStyle: '#1e1b18' });
    ctx.beginPath();
    ctx.moveTo(...point(e));
  }
  function move(e) {
    if (!drawing.current) return;
    const ctx = ref.current.getContext('2d');
    ctx.lineTo(...point(e));
    ctx.stroke();
  }
  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    onChange(ref.current.toDataURL('image/png'));
  }

  return (
    <div className="sig-pad">
      <div className="row between">
        <span className="small">{label}</span>
        <button type="button" className="btn sm ghost" onClick={() => onChange('')}>Effacer</button>
      </div>
      <canvas ref={ref} width={560} height={200} aria-label={`Signature : ${label}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    </div>
  );
}
