import {
  BoxRenderable,
  InputRenderable,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core"
import type { Project } from "../domain/project.ts"

export function resolveProjectSelection(
  inputPath: string,
  projects: readonly Project[],
  selectedIndex: number,
): string | undefined {
  const path = inputPath.trim()
  if (path !== "") return path
  return projects[selectedIndex]?.repository
}

export class ProjectPickerDialog extends BoxRenderable {
  private readonly input: InputRenderable
  private readonly projectsText: TextRenderable
  private readonly errorText: TextRenderable
  private readonly instructions: TextRenderable
  private projects: readonly Project[] = []
  private availability = new Map<string, boolean>()
  private selectedIndex = 0
  private resolve: ((repository: string | undefined) => void) | undefined

  constructor(renderer: CliRenderer) {
    super(renderer, {
      id: "project-picker",
      visible: false,
      position: "absolute",
      left: "15%",
      top: "20%",
      width: "70%",
      height: "60%",
      zIndex: 101,
      backgroundColor: "#282a36",
      border: true,
      borderStyle: "rounded",
      flexDirection: "column",
      padding: 1,
      gap: 1,
    })

    this.projectsText = new TextRenderable(renderer, {
      id: "project-picker-projects",
      content: "",
      flexGrow: 1,
    })
    this.input = new InputRenderable(renderer, {
      id: "project-picker-path",
      width: "100%",
      placeholder: "Repository directory (optional)",
    })
    this.errorText = new TextRenderable(renderer, {
      id: "project-picker-error",
      content: "",
      fg: "#ff5555",
    })

    this.instructions = new TextRenderable(renderer, {
      id: "project-picker-instructions",
      content: "Choose a registered project, or enter a repository path to register.",
    })
    this.add(this.instructions)
    this.add(this.projectsText)
    this.add(this.input)
    this.add(this.errorText)
    this.add(new TextRenderable(renderer, {
      id: "project-picker-hint",
      content: "↑↓ choose project · Enter continue · Esc cancel",
      fg: "#888888",
    }))
  }

  open(projects: readonly Project[], availability: ReadonlyMap<string, boolean>, registrationOnly = false): Promise<string | undefined> {
    this.instructions.content = registrationOnly
      ? "Enter a Git repository path to register a project."
      : "Choose a registered project, or enter a repository path to register."
    this.projects = [...projects].sort((a, b) => a.name.localeCompare(b.name) || a.repository.localeCompare(b.repository))
    this.availability = new Map(availability)
    this.selectedIndex = 0
    this.input.value = ""
    this.errorText.content = ""
    this.renderProjects()
    if (registrationOnly) this.projectsText.content = ""
    this.visible = true
    this.input.focus()
    return new Promise<string | undefined>((resolve) => {
      this.resolve = resolve
    })
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "escape") {
      this.finish(undefined)
      return true
    }
    if (key.name === "up" || key.name === "down") {
      this.move(key.name === "up" ? -1 : 1)
      return true
    }
    if (key.name === "return" || (key.ctrl && key.name === "s")) {
      const repository = resolveProjectSelection(
        this.input.value,
        this.projects,
        this.selectedIndex,
      )
      if (repository === undefined) {
        this.errorText.content = "Select a registered project or enter a repository path."
        this.input.focus()
      } else {
        this.finish(repository)
      }
      return true
    }
    return false
  }

  private move(delta: number): void {
    if (this.projects.length === 0) return
    this.selectedIndex = Math.min(
      this.projects.length - 1,
      Math.max(0, this.selectedIndex + delta),
    )
    this.renderProjects()
  }

  private renderProjects(): void {
    if (this.projects.length === 0) {
      this.projectsText.content = "No registered projects yet. Enter a Git repository path below."
      return
    }
    this.projectsText.content = this.projects
      .map((project, index) => {
        const selected = index === this.selectedIndex ? ">" : " "
        const unavailable = this.availability.get(project.repository) === false ? " [unavailable]" : ""
        return `${selected} ${project.name}  ${project.repository}${unavailable}`
      })
      .join("\n")
  }

  private finish(repository: string | undefined): void {
    this.visible = false
    this.input.blur()
    const resolve = this.resolve
    this.resolve = undefined
    resolve?.(repository)
  }
}
