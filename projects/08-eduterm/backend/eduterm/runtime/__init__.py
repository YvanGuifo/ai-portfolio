"""Abstraction du moteur de conteneurs (Docker en production, factice pour les tests)."""

from .base import ContainerRuntime, PtyStream, WorkspaceSpec

__all__ = ["ContainerRuntime", "PtyStream", "WorkspaceSpec", "build_runtime"]


def build_runtime(settings) -> ContainerRuntime:
    if settings.runtime == "fake":
        from .fake import FakeRuntime

        return FakeRuntime()
    from .docker_runtime import DockerRuntime

    return DockerRuntime(settings)
