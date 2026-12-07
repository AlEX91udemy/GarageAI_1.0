"""Focused security tests for the paid agent execution endpoint."""
import asyncio
import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from starlette.requests import Request

import re
import tempfile
from pathlib import Path

from agents_service.app import AgentRequest, run_agents, _agent_request_windows, _repo_snapshot


def make_request(client_ip: str = "127.0.0.1") -> Request:
    return Request({
        "type": "http",
        "method": "POST",
        "path": "/agents/run",
        "headers": [],
        "client": (client_ip, 12345),
        "server": ("testserver", 80),
        "scheme": "http",
        "query_string": b"",
    })


class AgentEndpointAuthTests(unittest.TestCase):
    def setUp(self):
        _agent_request_windows.clear()

    def test_snapshot_contains_source_but_excludes_runtime_data(self):
        snapshot = _repo_snapshot()
        self.assertIn("--- FILE: server.ts ---", snapshot)
        self.assertIn("import express from", snapshot)
        self.assertIn("function requireAuth", snapshot)
        self.assertIn("async def run_agents", snapshot)
        self.assertIn("password: string", snapshot)
        included_files = re.findall(r"^--- FILE: (.+) ---$", snapshot, flags=re.MULTILINE)
        self.assertNotIn("data/garage_store.json", included_files)
        self.assertNotIn("package-lock.json", included_files)
        self.assertLessEqual(len(snapshot), 46000)

    def test_snapshot_redacts_generic_secret_and_token_assignments(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "review.ts"
            source.write_text(
                'const secret = "sentinel-secret-value"\n'
                'const authToken = "sentinel-token-value"\n'
                'const clientSecret = "sentinel-client-secret-value"\n',
                encoding="utf-8",
            )
            config = Path(directory) / "config.yaml"
            config.write_text(
                'authToken: "sentinel-mapping-token-value"\n'
                'clientSecret: "sentinel-mapping-secret-value"\n',
                encoding="utf-8",
            )
            with patch("agents_service.app.REPO_ROOT", Path(directory)):
                snapshot = _repo_snapshot()

        self.assertNotIn("sentinel-secret-value", snapshot)
        self.assertNotIn("sentinel-token-value", snapshot)
        self.assertNotIn("sentinel-client-secret-value", snapshot)
        self.assertNotIn("sentinel-mapping-token-value", snapshot)
        self.assertNotIn("sentinel-mapping-secret-value", snapshot)
        self.assertGreaterEqual(snapshot.count("[REDACTED]"), 5)
    def test_disabled_when_api_token_is_not_configured(self):
        with patch.dict(os.environ, {"AGENTS_API_TOKEN": ""}, clear=False):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(run_agents(AgentRequest(task="review project"), make_request(), None))
        self.assertEqual(ctx.exception.status_code, 503)

    def test_rejects_missing_token(self):
        with patch.dict(os.environ, {"AGENTS_API_TOKEN": "expected-secret"}, clear=False):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(run_agents(AgentRequest(task="review project"), make_request(), None))
        self.assertEqual(ctx.exception.status_code, 401)

    def test_rejects_wrong_token(self):
        with patch.dict(os.environ, {"AGENTS_API_TOKEN": "expected-secret"}, clear=False):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(run_agents(AgentRequest(task="review project"), make_request(), "wrong-secret"))
        self.assertEqual(ctx.exception.status_code, 401)

    def test_rate_limit_blocks_sixth_authorized_request(self):
        with patch.dict(
            os.environ,
            {
                "AGENTS_API_TOKEN": "expected-secret",
                "GEMINI_API_KEY": "",
                "GOOGLE_GENAI_USE_VERTEXAI": "",
            },
            clear=False,
        ):
            for _ in range(5):
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(run_agents(AgentRequest(task="review project"), make_request("192.0.2.1"), "expected-secret"))
                self.assertEqual(ctx.exception.status_code, 503)
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(run_agents(AgentRequest(task="review project"), make_request("192.0.2.1"), "expected-secret"))
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertIn("Retry-After", ctx.exception.headers)

    def test_orchestrator_runs_selected_agents_with_source_snapshot(self):
        calls = []

        async def fake_run_agent(agent, name, prompt):
            calls.append((name, prompt))
            return f"{name} result"

        with patch.dict(
            os.environ,
            {
                "AGENTS_API_TOKEN": "expected-secret",
                "GEMINI_API_KEY": "",
                "GOOGLE_GENAI_USE_VERTEXAI": "true",
            },
            clear=False,
        ), patch("agents_service.app._build_agents", return_value={
            "architect": object(),
            "qa": object(),
        }), patch("agents_service.app._run_agent", side_effect=fake_run_agent):
            response = asyncio.run(
                run_agents(
                    AgentRequest(task="Audit tenant isolation", agents=["architect", "qa"]),
                    make_request("192.0.2.2"),
                    "expected-secret",
                )
            )

        self.assertEqual(response.task, "Audit tenant isolation")
        self.assertEqual(response.results, {
            "architect": "architect result",
            "qa": "qa result",
        })
        self.assertEqual({name for name, _ in calls}, {"architect", "qa"})
        self.assertTrue(all("Audit tenant isolation" in prompt for _, prompt in calls))
        self.assertTrue(all("--- FILE: server.ts ---" in prompt for _, prompt in calls))

    def test_rate_limit_uses_trusted_caller_identity_when_provided(self):
        from agents_service.app import _allow_agent_request

        with patch.dict(os.environ, {"AGENTS_API_TOKEN": "expected-secret"}, clear=False), patch(
            "agents_service.app._allow_agent_request", return_value=(False, 30)
        ) as rate_limit:
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    run_agents(
                        AgentRequest(task="review project"),
                        make_request("192.0.2.99"),
                        "expected-secret",
                        "user-abc",
                    )
                )
        self.assertEqual(ctx.exception.status_code, 429)
        rate_limit.assert_called_once_with("user:user-abc")

    def test_rejects_empty_or_duplicate_agent_selections(self):
        with patch.dict(
            os.environ,
            {
                "AGENTS_API_TOKEN": "expected-secret",
                "GEMINI_API_KEY": "",
                "GOOGLE_GENAI_USE_VERTEXAI": "false",
            },
            clear=False,
        ):
            for index, selection in enumerate(([], ["qa", "qa"], ["architect", "developer", "qa", "ops"])):
                with self.subTest(selection=selection):
                    with self.assertRaises(HTTPException) as ctx:
                        asyncio.run(
                            run_agents(
                                AgentRequest(task="review project", agents=selection),
                                make_request(f"192.0.2.{10 + index}"),
                                "expected-secret",
                            )
                        )
                    self.assertEqual(ctx.exception.status_code, 400)

    def test_omitted_agent_selection_uses_bounded_default(self):
        calls = []

        async def fake_run_agent(agent, name, prompt):
            calls.append(name)
            return f"{name} result"

        with patch.dict(os.environ, {
            "AGENTS_API_TOKEN": "expected-secret",
            "GEMINI_API_KEY": "",
            "GOOGLE_GENAI_USE_VERTEXAI": "true",
        }, clear=False), patch("agents_service.app._build_agents", return_value={
            name: {"model": "test", "instruction": "review"}
            for name in ("architect", "developer", "qa", "ops", "argon_reviewer")
        }), patch("agents_service.app._run_agent", side_effect=fake_run_agent):
            response = asyncio.run(run_agents(
                AgentRequest(task="review project"),
                make_request("192.0.2.77"),
                "expected-secret",
            ))

        self.assertEqual(set(response.results), {"architect", "qa", "ops"})
        self.assertLessEqual(len(calls), 3)

    def test_valid_token_reaches_provider_configuration_check(self):
        with patch.dict(
            os.environ,
            {
                "AGENTS_API_TOKEN": "expected-secret",
                "GEMINI_API_KEY": "",
                "GOOGLE_GENAI_USE_VERTEXAI": "",
            },
            clear=False,
        ):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(run_agents(AgentRequest(task="review project"), make_request(), "expected-secret"))
        self.assertEqual(ctx.exception.status_code, 503)
        self.assertIn("GEMINI_API_KEY", str(ctx.exception.detail))

    def test_supports_carbon_neon_hydrogen_reviewers_and_model_override(self):
        from agents_service.app import _build_agents, AVAILABLE_MODELS

        default_agents = _build_agents()
        self.assertEqual(default_agents["carbon_reviewer"]["model"], "gemini-4-carbon-high")
        self.assertEqual(default_agents["neon_reviewer"]["model"], "gemini-4-neon")
        self.assertEqual(default_agents["hydrogen_reviewer"]["model"], "gemini-4-hydrogen")
        self.assertEqual(default_agents["argon_reviewer"]["model"], "gemini-4-argon")
        self.assertEqual(default_agents["orchestrator"]["model"], "gemini-pro-orchestrator")
        self.assertIn("gemini-pro-orchestrator", AVAILABLE_MODELS)
        self.assertIn("gemini-4-carbon", AVAILABLE_MODELS)
        self.assertIn("gemini-4-carbon-high", AVAILABLE_MODELS)

        overridden = _build_agents("gemini-4-carbon-high")
        self.assertEqual(overridden["architect"]["model"], "gemini-4-carbon-high")

        with patch.dict(
            os.environ,
            {
                "AGENTS_API_TOKEN": "expected-secret",
                "GOOGLE_GENAI_USE_VERTEXAI": "true",
            },
            clear=False,
        ):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    run_agents(
                        AgentRequest(task="review project", agents=["carbon_reviewer"], model="unknown-model-xyz"),
                        make_request("192.0.2.88"),
                        "expected-secret",
                    )
                )
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("Unsupported model", str(ctx.exception.detail))


class AgentClientLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_model_not_found_retries_with_fallback_model(self):
        from types import SimpleNamespace
        from agents_service.app import _run_agent

        calls = []

        class FakeModels:
            async def generate_content(self, **kwargs):
                calls.append(kwargs["model"])
                if len(calls) == 1:
                    raise RuntimeError("NOT_FOUND: model does not exist")
                return SimpleNamespace(text="fallback answer")

        class FakeAio:
            def __init__(self):
                self.models = FakeModels()

            async def aclose(self):
                pass

        class FakeClient:
            def __init__(self, **_kwargs):
                self.aio = FakeAio()

        with patch("agents_service.app.genai.Client", side_effect=lambda **kwargs: FakeClient(**kwargs)), patch("agents_service.app.FALLBACK_MODEL", "fallback-model"):
            with patch.dict(os.environ, {"GOOGLE_GENAI_USE_VERTEXAI": "true"}, clear=False):
                result = await _run_agent({"model": "missing-model", "instruction": "Act as QA."}, "qa", "Review this repository.")

        self.assertEqual(result, "fallback answer")
        self.assertEqual(calls, ["missing-model", "fallback-model"])

    async def test_client_closes_and_agent_instruction_is_passed_separately(self):
        from types import SimpleNamespace

        from agents_service.app import _run_agent

        class FakeModels:
            async def generate_content(self, **kwargs):
                self.kwargs = kwargs
                return SimpleNamespace(text="agent answer")

        class FakeAio:
            def __init__(self):
                self.models = FakeModels()
                self.closed = False

            async def aclose(self):
                self.closed = True

        class FakeClient:
            def __init__(self, **_kwargs):
                self.aio = FakeAio()

        client = FakeClient()
        with patch("agents_service.app.genai.Client", return_value=client):
            with patch.dict(os.environ, {"GOOGLE_GENAI_USE_VERTEXAI": "true"}, clear=False):
                result = await _run_agent(
                    {"model": "gemini-test", "instruction": "Act as QA."},
                    "qa",
                    "Review this repository.",
                )

        self.assertEqual(result, "agent answer")
        self.assertTrue(client.aio.closed)
        self.assertEqual(client.aio.models.kwargs["model"], "gemini-test")
        self.assertEqual(client.aio.models.kwargs["contents"], "Review this repository.")
        self.assertEqual(
            client.aio.models.kwargs["config"].system_instruction,
            "Act as QA.",
        )

    async def test_eu_vertex_uses_european_multiregion_endpoint(self):
        from types import SimpleNamespace
        from agents_service.app import _run_agent

        client_options = []

        class FakeModels:
            async def generate_content(self, **_kwargs):
                return SimpleNamespace(text="agent answer")

        class FakeAio:
            models = FakeModels()

            async def aclose(self):
                pass

        class FakeClient:
            aio = FakeAio()

            def __init__(self, **kwargs):
                client_options.append(kwargs)

        with patch("agents_service.app.genai.Client", FakeClient):
            with patch.dict(
                os.environ,
                {
                    "GOOGLE_GENAI_USE_VERTEXAI": "true",
                    "GOOGLE_CLOUD_LOCATION": "eu",
                    "GOOGLE_CLOUD_PROJECT": "garage-ai-test",
                },
                clear=False,
            ):
                await _run_agent(
                    {"model": "gemini-test", "instruction": "Act as QA."},
                    "qa",
                    "Check endpoint selection.",
                )

        self.assertEqual(client_options[0]["location"], "eu")
        self.assertEqual(
            client_options[0]["http_options"].base_url,
            "https://aiplatform.eu.rep.googleapis.com",
        )

    async def test_client_closes_when_provider_call_raises(self):
        from types import SimpleNamespace

        from agents_service.app import _run_agent

        class FakeModels:
            async def generate_content(self, **_kwargs):
                raise RuntimeError("simulated provider failure")

        class FakeAio:
            def __init__(self):
                self.models = FakeModels()
                self.closed = False

            async def aclose(self):
                self.closed = True

        class FakeClient:
            def __init__(self, **_kwargs):
                self.aio = FakeAio()

        client = FakeClient()
        with patch("agents_service.app.genai.Client", return_value=client):
            with patch.dict(os.environ, {"GOOGLE_GENAI_USE_VERTEXAI": "true"}, clear=False):
                with self.assertRaisesRegex(RuntimeError, "simulated provider failure"):
                    await _run_agent(
                        {"model": "gemini-test", "instruction": "Act as QA."},
                        "qa",
                        "Review this repository.",
                    )

        self.assertTrue(client.aio.closed)


if __name__ == "__main__":
    unittest.main()
