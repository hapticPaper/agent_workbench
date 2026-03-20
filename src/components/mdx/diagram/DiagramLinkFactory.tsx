import { AbstractReactFactory } from "@projectstorm/react-canvas-core";
import type { GenerateModelEvent, GenerateWidgetEvent } from "@projectstorm/react-canvas-core";
import { DiagramLinkModel } from "./DiagramLinkModel";
import { DiagramLinkWidget } from "./DiagramLinkWidget";

export class DiagramLinkFactory extends AbstractReactFactory<DiagramLinkModel, any> {
  constructor() {
    super("diagram-link");
  }

  generateModel(_event: GenerateModelEvent): DiagramLinkModel {
    return new DiagramLinkModel();
  }

  generateReactWidget(event: GenerateWidgetEvent<DiagramLinkModel>) {
    return <DiagramLinkWidget link={event.model} diagramEngine={this.engine} />;
  }
}
