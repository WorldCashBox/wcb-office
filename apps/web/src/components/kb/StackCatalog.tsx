"use client";

import Link from "next/link";
import { Project, Resource } from "@/lib/kb";
import { ProjectStack } from "@/components/kb/ProjectStack";

type StackEntry = {
  project: Project;
  resources: Resource[];
};

type Props = {
  stacks: StackEntry[];
};

export function StackCatalog({ stacks }: Props) {
  if (!stacks.length) return null;

  return (
    <ul className="kb-stack-catalog">
      {stacks.map(({ project, resources }) => (
        <li key={project.id} className="kb-stack-catalog__item">
          <details className="kb-stack-fold">
            <summary className="kb-stack-fold__summary">
              <span className="kb-stack-fold__main">
                <span className="kb-stack-fold__title">{project.name}</span>
                {project.summary ? (
                  <span className="kb-stack-fold__lead">{project.summary}</span>
                ) : null}
              </span>
              <span className="kb-stack-fold__meta">
                <span className="kb-stack-fold__count">{resources.length}</span>
                <Link
                  href={`/kb/projects/${project.id}`}
                  className="kb-stack-fold__open"
                  onClick={(e) => e.stopPropagation()}
                >
                  Карточка
                </Link>
              </span>
            </summary>
            <div className="kb-stack-fold__body">
              <ProjectStack project={project} resources={resources} plain showHeader={false} />
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}
