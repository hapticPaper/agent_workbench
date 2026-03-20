import { PortWidget } from "@projectstorm/react-diagrams";
import type { DiagramEngine } from "@projectstorm/react-diagrams";
import type { DiagramNodeModel } from "./DiagramNodeModel";
import { parseValue } from "./badges";

interface DiagramNodeWidgetProps {
  node: DiagramNodeModel;
  engine: DiagramEngine;
}

const HEADER_COLORS: Record<string, string> = {
  input: "#4338ca",   // indigo
  output: "#059669",  // emerald
  default: "#334155", // slate
};

export function DiagramNodeWidget({ node, engine }: DiagramNodeWidgetProps) {
  if (node.isCompact()) {
    return <CompactNode node={node} engine={engine} />;
  }
  return <RichNode node={node} engine={engine} />;
}

function CompactNode({ node, engine }: DiagramNodeWidgetProps) {
  const headerBg = HEADER_COLORS[node.nodeType] ?? HEADER_COLORS.default;
  return (
    <div
      style={{
        minWidth: 160,
        background: "#1e1e32",
        border: `1px solid ${node.isSelected() ? "#6366f1" : "#2a2a45"}`,
        borderRadius: 8,
        color: "#e8e8f0",
        fontSize: 12,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        height: 40,
        position: "relative",
        padding: "0 12px",
        borderTop: `3px solid ${headerBg}`,
      }}
    >
      {/* Default ports */}
      <PortDot port={node.getPort("in")!} engine={engine} side="left" />
      <span style={{ fontWeight: 500 }}>{node.label}</span>
      <PortDot port={node.getPort("out")!} engine={engine} side="right" />
    </div>
  );
}

function RichNode({ node, engine }: DiagramNodeWidgetProps) {
  const headerBg = HEADER_COLORS[node.nodeType] ?? HEADER_COLORS.default;
  const attrs = Object.entries(node.attributes);

  return (
    <div
      style={{
        minWidth: 200,
        maxWidth: 320,
        background: "#1e1e32",
        border: `1px solid ${node.isSelected() ? "#6366f1" : "#2a2a45"}`,
        borderRadius: 8,
        color: "#e8e8f0",
        fontSize: 12,
        position: "relative",
        overflow: "visible",
      }}
    >
      {/* Default ports */}
      <PortDot port={node.getPort("in")!} engine={engine} side="left" />
      <PortDot port={node.getPort("out")!} engine={engine} side="right" />

      {/* Header */}
      <div
        style={{
          background: headerBg,
          padding: "8px 12px",
          borderTopLeftRadius: 7,
          borderTopRightRadius: 7,
          borderBottom: "1px solid rgba(255,255,255,0.1)",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 13, color: "#fff" }}>
          {node.label}
        </div>
      </div>

      {/* Description */}
      {node.description && (
        <div
          style={{
            padding: "8px 12px",
            fontSize: 11,
            color: "#9090a8",
            lineHeight: 1.4,
            borderBottom: attrs.length > 0 ? "1px solid #2a2a45" : undefined,
          }}
        >
          {node.description}
        </div>
      )}

      {/* Attributes */}
      {attrs.length > 0 && (
        <div style={{ padding: "4px 12px 8px" }}>
          {attrs.map(([key, rawValue]) => {
            const { text, badge } = parseValue(rawValue);
            const fieldPort = node.getPort(`field-${key}`);
            const portDir = node.fieldPortDirs.get(key);

            return (
              <div
                key={key}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "3px 0",
                  fontSize: 11,
                  borderBottom: "1px solid rgba(255,255,255,0.04)",
                  position: "relative",
                }}
              >
                {/* Field input port (left) */}
                {fieldPort && (portDir === "in" || portDir === "both") && (
                  <div style={{ position: "absolute", left: -18, top: "50%", transform: "translateY(-50%)", zIndex: 10 }}>
                    <PortWidget port={fieldPort} engine={engine}>
                      <div className="port-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: "#6366f1", border: "1px solid rgba(255,255,255,0.2)" }} />
                    </PortWidget>
                  </div>
                )}

                <span style={{ color: "rgba(255,255,255,0.6)", marginRight: 8 }}>
                  {key}
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span
                    style={{
                      fontFamily: "monospace",
                      background: "rgba(0,0,0,0.2)",
                      padding: "1px 5px",
                      borderRadius: 3,
                      color: "#e2e8f0",
                      maxWidth: 140,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {text}
                  </span>
                  {badge && (
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 600,
                        padding: "1px 5px",
                        borderRadius: 3,
                        color: badge.info.color,
                        background: badge.info.bg,
                        textTransform: "uppercase",
                        letterSpacing: "0.5px",
                      }}
                    >
                      {badge.label}
                    </span>
                  )}
                </span>

                {/* Field output port (right) */}
                {fieldPort && (portDir === "out" || portDir === "both") && (
                  <div style={{ position: "absolute", right: -18, top: "50%", transform: "translateY(-50%)", zIndex: 10 }}>
                    <PortWidget port={fieldPort} engine={engine}>
                      <div className="port-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: "#6366f1", border: "1px solid rgba(255,255,255,0.2)" }} />
                    </PortWidget>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PortDot({
  port,
  engine,
  side,
}: {
  port: any;
  engine: DiagramEngine;
  side: "left" | "right";
}) {
  return (
    <div
      style={{
        position: "absolute",
        [side]: -6,
        top: "50%",
        transform: "translateY(-50%)",
        zIndex: 10,
        pointerEvents: "all",
      }}
    >
      <PortWidget port={port} engine={engine}>
        <div
          className="port-dot"
          style={{
            width: 10,
            height: 10,
            borderRadius: "50%",
            background: "#64748b",
            border: "2px solid #1e1e32",
            transition: "all 0.2s",
          }}
        />
      </PortWidget>
    </div>
  );
}
