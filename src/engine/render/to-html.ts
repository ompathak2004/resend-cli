import { type ComponentType, createElement, type ReactElement } from 'react';
import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Row,
  render,
  Section,
  Text,
} from 'react-email';
import type { Theme } from './theme';
import {
  type ComponentTag,
  isStyle,
  type PropValue,
  type RenderNode,
  resolveValue,
} from './tree';

const COMPONENTS: Record<
  ComponentTag,
  ComponentType<Record<string, unknown>>
> = {
  Body: Body as ComponentType<Record<string, unknown>>,
  Button: Button as ComponentType<Record<string, unknown>>,
  Column: Column as ComponentType<Record<string, unknown>>,
  Container: Container as ComponentType<Record<string, unknown>>,
  Head: Head as ComponentType<Record<string, unknown>>,
  Heading: Heading as unknown as ComponentType<Record<string, unknown>>,
  Hr: Hr as ComponentType<Record<string, unknown>>,
  Html: Html as ComponentType<Record<string, unknown>>,
  Img: Img as ComponentType<Record<string, unknown>>,
  Link: Link as ComponentType<Record<string, unknown>>,
  Preview: Preview as unknown as ComponentType<Record<string, unknown>>,
  Row: Row as unknown as ComponentType<Record<string, unknown>>,
  Section: Section as ComponentType<Record<string, unknown>>,
  Text: Text as ComponentType<Record<string, unknown>>,
};

const resolveProp = (value: PropValue, theme: Theme): unknown => {
  if (isStyle(value)) {
    const style: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      style[key] = resolveValue(inner, theme);
    }
    return style;
  }
  return resolveValue(value, theme);
};

export const toElement = (tree: RenderNode, theme: Theme): ReactElement => {
  const props: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(tree.props)) {
    props[key] = resolveProp(value, theme);
  }
  const children = tree.children.map((child) =>
    typeof child === 'string' ? child : toElement(child, theme),
  );
  const type =
    (COMPONENTS as Record<string, ComponentType<Record<string, unknown>>>)[
      tree.tag
    ] ?? tree.tag;
  return createElement(type, props, ...children);
};

export const toHtml = (tree: RenderNode, theme: Theme): Promise<string> =>
  render(toElement(tree, theme), { pretty: false });
