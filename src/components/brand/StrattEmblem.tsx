/**
 * Stratt HQ orbital emblem for `next/og` ImageResponse (Satori): an emerald core crossed by a tilted gold
 * orbit on obsidian. Kept inside the central 80% so it survives maskable/rounded app-icon crops.
 */
export function StrattEmblem({ size }: { size: number }) {
  const s = (fraction: number) => Math.round(size * fraction);
  const orbitWidth = s(0.76);
  const orbitHeight = s(0.24);
  const tilt = -24;
  const radians = (tilt * Math.PI) / 180;
  const satellite = s(0.075);
  const satelliteX = size / 2 + (orbitWidth / 2) * Math.cos(radians) - satellite / 2;
  const satelliteY = size / 2 + (orbitWidth / 2) * Math.sin(radians) - satellite / 2;

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        backgroundColor: "#060912",
        backgroundImage: "radial-gradient(circle at 50% 46%, #0c2a2a 0%, #081420 38%, #060912 70%)",
      }}
    >
      <div
        style={{
          position: "absolute",
          width: s(0.7),
          height: s(0.7),
          borderRadius: "50%",
          backgroundImage: "radial-gradient(circle, rgba(16,185,129,0.42) 0%, rgba(16,185,129,0.12) 45%, rgba(16,185,129,0) 70%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          width: s(0.74),
          height: s(0.74),
          borderRadius: "50%",
          border: `${Math.max(1, s(0.008))}px solid rgba(245,158,11,0.35)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          width: s(0.34),
          height: s(0.34),
          borderRadius: "50%",
          backgroundImage: "radial-gradient(circle at 34% 30%, #d1fae5 0%, #34d399 22%, #10b981 48%, #065f46 100%)",
          boxShadow: `0 0 ${s(0.12)}px rgba(16,185,129,0.85)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          width: orbitWidth,
          height: orbitHeight,
          borderRadius: "50%",
          border: `${Math.max(2, s(0.02))}px solid #f59e0b`,
          transform: `rotate(${tilt}deg)`,
          boxShadow: `0 0 ${s(0.04)}px rgba(245,158,11,0.75)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: satelliteX,
          top: satelliteY,
          width: satellite,
          height: satellite,
          borderRadius: "50%",
          backgroundColor: "#fde68a",
          boxShadow: `0 0 ${s(0.05)}px #f59e0b`,
        }}
      />
    </div>
  );
}
