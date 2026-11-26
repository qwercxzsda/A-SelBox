import {
  Accordion,
  ActionIcon,
  Alert,
  Autocomplete,
  Button,
  Checkbox,
  CloseButton,
  Drawer,
  Input,
  InputWrapper,
  Modal,
  Paper,
  Select,
  Table,
  Tabs,
  createTheme,
  DEFAULT_THEME,
} from "@mantine/core";
import { drawerScrollLockRef } from "./drawer-scroll-lock.ts";

const cyan = DEFAULT_THEME.colors.cyan;

/** Text of a destructive subtle button; Mantine's red is too pale as small text on white. */
export const DESTRUCTIVE_ACTION_COLOR = "#9e1834";

/** The family name of the font the app ships (`@fontsource-variable/inter`). */
export const APP_FONT = '"Inter Variable"';

/** Shared visual defaults; individual views retain their own information layout. */
export const appTheme = createTheme({
  primaryColor: "cyan",
  primaryShade: 8,
  // Small links and actions remain readable on white, canvas, and tinted surfaces.
  colors: {
    cyan: [
      cyan[0],
      cyan[1],
      cyan[2],
      cyan[3],
      cyan[4],
      cyan[5],
      cyan[6],
      cyan[7],
      cyan[9],
      "#095d6c",
    ],
  },
  defaultRadius: "sm",
  radius: { xs: "4px", sm: "6px", md: "8px", lg: "12px", xl: "16px" },
  // Text, Buttons and Inputs follow --ui-font-caption (12px) and --ui-font-data/control (13px).
  fontSizes: { xs: "12px", sm: "13px" },
  fontFamily: `${APP_FONT}, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`,
  headings: { fontWeight: "600" },
  components: {
    Alert: Alert.extend({ classNames: { title: "ui-alert-title", message: "ui-alert-message" } }),
    Paper: Paper.extend({
      defaultProps: { radius: "md" },
      classNames: { root: "ui-surface" },
    }),
    Button: Button.extend({ classNames: { root: "ui-button" } }),
    ActionIcon: ActionIcon.extend({ classNames: { root: "ui-icon-button" } }),
    CloseButton: CloseButton.extend({ classNames: { root: "ui-close-button" } }),
    Checkbox: Checkbox.extend({ classNames: { root: "ui-checkbox" } }),
    Select: Select.extend({ classNames: { option: "ui-choice-option" } }),
    Autocomplete: Autocomplete.extend({ classNames: { option: "ui-choice-option" } }),
    Input: Input.extend({ classNames: { input: "ui-input" } }),
    InputWrapper: InputWrapper.extend({
      classNames: { label: "ui-input-label", description: "ui-input-description" },
    }),
    Table: Table.extend({
      defaultProps: { horizontalSpacing: 12, verticalSpacing: 8, tabularNums: true },
      classNames: { table: "ui-table", th: "ui-table-heading", td: "ui-table-cell" },
    }),
    // DetailDrawer composes Drawer.Root; the Drawer class names style its parts.
    Drawer: Drawer.extend({
      classNames: {
        content: "ui-drawer-content",
        header: "ui-drawer-header",
        title: "ui-drawer-title",
        body: "ui-drawer-body",
      },
    }),
    DrawerRoot: Drawer.Root.extend({
      // Native CSS locks the page without canceling zoom or browser navigation gestures.
      defaultProps: { lockScroll: false },
    }),
    DrawerContent: Drawer.Content.extend({ defaultProps: { ref: drawerScrollLockRef } }),
    // Modals share the drawer header, title, padding and page lock.
    Modal: Modal.extend({
      defaultProps: { lockScroll: false },
      classNames: { header: "ui-drawer-header", title: "ui-drawer-title", body: "ui-drawer-body" },
    }),
    ModalContent: Modal.Content.extend({ defaultProps: { ref: drawerScrollLockRef } }),
    Tabs: Tabs.extend({
      classNames: { list: "ui-tabs-list", tab: "ui-tabs-tab", panel: "ui-tabs-panel" },
    }),
    Accordion: Accordion.extend({
      classNames: { item: "ui-accordion-item", control: "ui-accordion-control" },
    }),
  },
});
