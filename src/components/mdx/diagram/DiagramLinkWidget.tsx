import type { DiagramLinkModel } from "./DiagramLinkModel";
import type { DiagramEngine } from "@projectstorm/react-diagrams";

interface DiagramLinkWidgetProps {
  link: DiagramLinkModel;
  diagramEngine: DiagramEngine;
}

export function DiagramLinkWidget({ link }: DiagramLinkWidgetProps) {
  const path = link.getSVGPath();
  if (!path) return null;

  const strokeColor = "#6366f1";
  const animated = link.isAnimated;
  const markerId = `arrow-${strokeColor.replace("#", "")}`;

  const style: React.CSSProperties = animated
    ? { strokeDasharray: "12 4", animation: "diagramFlow 1s linear infinite" }
    : {};

  return (
    <g className="diagram-link">
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX={8}
          refY={5}
          markerWidth={6}
          markerHeight={6}
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill={strokeColor} />
        </marker>
      </defs>
      <path
        d={path}
        stroke={strokeColor}
        strokeWidth={2}
        fill="none"
        style={style}
        markerEnd={`url(#${markerId})`}
        strokeLinecap="round"
      />
      {/* Wider invisible path for hover */}
      <path
        d={path}
        stroke="transparent"
        strokeWidth={10}
        fill="none"
        onMouseEnter={() => link.setSelected(true)}
        onMouseLeave={() => link.setSelected(false)}
        style={{ cursor: "pointer" }}
      />
      {/* Edge label */}
      {link.edgeLabel && <LinkLabel link={link} label={link.edgeLabel} />}
    </g>
  );
}

function LinkLabel({ link, label }: { link: DiagramLinkModel; label: string }) {
  const points = link.getPoints();
  if (points.length < 2) return null;

  const midIdx = Math.floor(points.length / 2);
  const p1 = points[midIdx - 1] ?? points[0];
  const p2 = points[midIdx] ?? points[1];
  if (!p1 || !p2) return null;

  const x = (p1.getX() + p2.getX()) / 2;
  const y = (p1.getY() + p2.getY()) / 2;
  const width = Math.max(60, label.length * 7);

  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect
        x={-width / 2}
        y={-11}
        width={width}
        height={22}
        rx={4}
        fill="#161625"
        stroke="#2a2a45"
        strokeWidth={1}
      />
      <text
        x={0}
        y={4}
        textAnchor="middle"
        fill="#9090a8"
        fontSize={10}
        fontWeight={500}
        style={{ pointerEvents: "none" }}
      >
        {label}
      </text>
    </g>
  );
}
