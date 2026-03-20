import { NodeModel, DefaultPortModel, PortModelAlignment } from "@projectstorm/react-diagrams";

export interface DiagramNodeOptions {
  id: string;
  label: string;
  type?: "input" | "output" | "default";
  description?: string;
  attributes?: Record<string, string>;
  fieldPorts?: Map<string, "in" | "out" | "both">;
}

export class DiagramNodeModel extends NodeModel {
  label: string;
  nodeType: "input" | "output" | "default";
  description?: string;
  attributes: Record<string, string>;
  fieldPortDirs: Map<string, "in" | "out" | "both">;

  constructor(options: DiagramNodeOptions) {
    super({ ...options, type: "diagram-node" });
    this.label = options.label;
    this.nodeType = options.type ?? "default";
    this.description = options.description;
    this.attributes = options.attributes ?? {};
    this.fieldPortDirs = options.fieldPorts ?? new Map();

    // Default in/out ports for node-level connections
    this.addPort(
      new DefaultPortModel({
        in: true,
        name: "in",
        alignment: PortModelAlignment.LEFT,
      }),
    );
    this.addPort(
      new DefaultPortModel({
        in: false,
        name: "out",
        alignment: PortModelAlignment.RIGHT,
      }),
    );

    // Field ports for attributes referenced by edges
    for (const [key, dir] of this.fieldPortDirs) {
      this.getOrCreateFieldPort(key, dir);
    }
  }

  getOrCreateFieldPort(key: string, dir: "in" | "out" | "both" = "out"): DefaultPortModel {
    const portName = `field-${key}`;
    let port = this.getPort(portName) as DefaultPortModel | null;
    if (!port) {
      port = new DefaultPortModel({
        in: dir === "in" || dir === "both",
        name: portName,
        alignment: dir === "in" ? PortModelAlignment.LEFT : PortModelAlignment.RIGHT,
        label: key,
      });
      this.addPort(port);
    }
    return port;
  }

  isCompact(): boolean {
    return !this.description && Object.keys(this.attributes).length === 0;
  }
}
