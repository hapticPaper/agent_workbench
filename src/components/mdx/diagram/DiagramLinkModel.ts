import { DefaultLinkModel } from "@projectstorm/react-diagrams";

export class DiagramLinkModel extends DefaultLinkModel {
  edgeLabel?: string;
  isAnimated: boolean;

  constructor(options: { label?: string; animated?: boolean } = {}) {
    super({ type: "diagram-link", width: 2, ...options });
    this.edgeLabel = options.label;
    this.isAnimated = options.animated ?? false;
  }
}
