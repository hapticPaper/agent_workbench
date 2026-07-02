/**
 * MDX component registry.
 *
 * All custom components that agents can produce in their MDX output.
 * This map is passed to the MDX evaluate() call so that <AgentChart>,
 * <CodeBlock>, <DataTable>, etc. resolve at render time.
 */

export { AgentChart } from "./AgentChart";
export { CodeBlock, MdxPre } from "./CodeBlock";
export { DataTable } from "./DataTable";
export { AgentDiagram } from "./AgentDiagram";
export { Callout } from "./Callout";
export { MetricCard, MetricGrid } from "./MetricCard";
export { Card } from "./Card";
export { Grid, GridItem } from "./Grid";
export { Image } from "./Image";
export { MdxLink, LinkPreviewProvider } from "./MdxLink";

import { AgentChart } from "./AgentChart";
import { CodeBlock, MdxPre } from "./CodeBlock";
import { DataTable } from "./DataTable";
import { AgentDiagram } from "./AgentDiagram";
import { Callout } from "./Callout";
import { MetricCard, MetricGrid } from "./MetricCard";
import { Card } from "./Card";
import { Grid, GridItem } from "./Grid";
import { Image } from "./Image";
import { MdxLink } from "./MdxLink";

/**
 * Component map passed to MDX evaluate().
 * Keys are the JSX tag names agents use in their output.
 */
export const mdxComponents: Record<string, React.ComponentType<any>> = {
  // Custom widgets
  AgentChart,
  CodeBlock,
  DataTable,
  AgentDiagram,
  Callout,
  MetricCard,
  MetricGrid,
  Card,
  Grid,
  GridItem,
  Image,

  // Common model aliases (models sometimes use plural or alternate names)
  CodeBlocks: CodeBlock,

  // Override built-in elements for better rendering
  pre: MdxPre,
  a: MdxLink,
};
