import { AbstractReactFactory } from "@projectstorm/react-canvas-core";
import type { GenerateModelEvent, GenerateWidgetEvent } from "@projectstorm/react-canvas-core";
import { DiagramNodeModel } from "./DiagramNodeModel";
import { DiagramNodeWidget } from "./DiagramNodeWidget";

export class DiagramNodeFactory extends AbstractReactFactory<DiagramNodeModel, any> {
  constructor() {
    super("diagram-node");
  }

  generateModel(_event: GenerateModelEvent): DiagramNodeModel {
    return new DiagramNodeModel({ id: "default", label: "Node" });
  }

  generateReactWidget(event: GenerateWidgetEvent<DiagramNodeModel>) {
    return <DiagramNodeWidget engine={this.engine} node={event.model} />;
  }
}
