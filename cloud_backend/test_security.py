"""Hardware-independent regression tests for the hosted cloud API."""
import os
import unittest
from unittest.mock import AsyncMock, patch

os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key")

from fastapi import HTTPException

from cloud_backend import main as api


class AudioValidationTests(unittest.TestCase):
    def test_rejects_unsupported_extension_with_client_error(self):
        with self.assertRaises(HTTPException) as raised:
            api.validate_audio(b"not audio", "recording.aac", "audio/aac")
        self.assertEqual(raised.exception.status_code, 415)

    def test_rejects_mismatched_media_type(self):
        with self.assertRaises(HTTPException) as raised:
            api.validate_audio(b"RIFF0000WAVE", "recording.wav", "text/plain")
        self.assertEqual(raised.exception.status_code, 415)

    def test_accepts_wav_signature_and_supported_mime(self):
        self.assertEqual(
            api.validate_audio(b"RIFF0000WAVE", "recording.wav", "audio/wav"),
            "audio/wav",
        )

    def test_filename_is_reduced_to_safe_basename(self):
        result = api.safe_filename("../../motor recording.wav")
        self.assertEqual(result, "motor_recording.wav")
        self.assertNotIn("/", result)
        self.assertNotIn("\\\\", result)


class AuthenticationAndAuthorizationTests(unittest.IsolatedAsyncioTestCase):
    async def test_missing_bearer_token_is_rejected(self):
        with self.assertRaises(HTTPException) as raised:
            await api.current_user(None)
        self.assertEqual(raised.exception.status_code, 401)

    async def test_invalid_supabase_session_is_rejected(self):
        with patch.object(api, "sb_request", new=AsyncMock(side_effect=HTTPException(401, "invalid"))):
            with self.assertRaises(HTTPException) as raised:
                await api.current_user("Bearer expired-token")
        self.assertEqual(raised.exception.status_code, 401)

    async def test_viewer_cannot_submit_assessment(self):
        user = {"id": "user-viewer", "token": "jwt"}
        with patch.object(api, "active_memberships", new=AsyncMock(return_value=[
            {"organization_id": "org-1", "role": "viewer", "status": "active"}
        ])):
            with patch.object(api, "sb_request", new=AsyncMock(return_value=[{"id": "org-1", "status": "active"}])):
                with self.assertRaises(HTTPException) as raised:
                    await api.require_asset_access(user, "asset-1", write=True)
        self.assertEqual(raised.exception.status_code, 403)

    async def test_staff_can_read_asset_but_cannot_bypass_tenant_boundary(self):
        user = {"id": "staff-1", "token": "jwt"}
        memberships = [{"organization_id": "org-1", "role": "staff", "status": "active"}]
        async def sb_side_effect(method, path, token, **kwargs):
            if path == "/rest/v1/organizations":
                return [{"id": "org-1", "status": "active"}]
            if path == "/rest/v1/assets":
                return [{"id": "asset-1", "organization_id": "org-1", "name": "Motor",
                         "asset_type": "motor", "metadata": {}}]
            raise AssertionError(path)
        with patch.object(api, "active_memberships", new=AsyncMock(return_value=memberships)):
            with patch.object(api, "sb_request", new=AsyncMock(side_effect=sb_side_effect)):
                org_id, asset = await api.require_asset_access(user, "asset-1", write=False)
        self.assertEqual(org_id, "org-1")
        self.assertEqual(asset["id"], "asset-1")

    async def test_staff_cannot_archive_or_update_asset(self):
        asset = {"id": "asset-1", "organization_id": "org-1", "name": "Motor", "metadata": {}}
        with patch.object(api, "require_asset_access", new=AsyncMock(return_value=("org-1", asset))):
            with patch.object(api, "require_org_access", new=AsyncMock(return_value=(
                {"role": "staff"}, {"id": "org-1", "status": "active"}
            ))):
                with self.assertRaises(HTTPException) as raised:
                    await api.update_asset("asset-1", api.AssetUpdate(archived=True), {"id": "staff-1", "token": "jwt"})
        self.assertEqual(raised.exception.status_code, 403)

    async def test_admin_cannot_overwrite_baseline_through_asset_patch(self):
        asset = {"id": "asset-1", "organization_id": "org-1", "name": "Motor", "metadata": {}}
        with patch.object(api, "require_asset_access", new=AsyncMock(return_value=("org-1", asset))):
            with patch.object(api, "require_org_access", new=AsyncMock(return_value=(
                {"role": "customer_admin"}, {"id": "org-1", "status": "active"}
            ))):
                with self.assertRaises(HTTPException) as raised:
                    await api.update_asset("asset-1", api.AssetUpdate(metadata={
                        "monitoring_baseline": {"fake": True}
                    }), {"id": "admin-1", "token": "jwt"})
        self.assertEqual(raised.exception.status_code, 422)

    async def test_asset_from_another_organisation_is_denied(self):
        user = {"id": "staff-org-1", "token": "jwt"}
        memberships = [{"organization_id": "org-1", "role": "staff", "status": "active"}]
        async def sb_side_effect(method, path, token, **kwargs):
            if path == "/rest/v1/organizations":
                return [{"id": "org-1", "status": "active"}]
            if path == "/rest/v1/assets":
                # The asset lookup is constrained to the caller's organisation.
                self.assertEqual(kwargs["params"]["organization_id"], "eq.org-1")
                return []
            raise AssertionError(path)
        with patch.object(api, "active_memberships", new=AsyncMock(return_value=memberships)):
            with patch.object(api, "sb_request", new=AsyncMock(side_effect=sb_side_effect)):
                with self.assertRaises(HTTPException) as raised:
                    await api.require_asset_access(user, "asset-in-org-2")
        self.assertEqual(raised.exception.status_code, 403)

    async def test_archived_asset_is_not_accessible(self):
        user = {"id": "admin-1", "token": "jwt"}
        memberships = [{"organization_id": "org-1", "role": "customer_admin", "status": "active"}]
        async def sb_side_effect(method, path, token, **kwargs):
            if path == "/rest/v1/organizations":
                return [{"id": "org-1", "status": "active"}]
            if path == "/rest/v1/assets":
                return [{"id": "asset-1", "organization_id": "org-1", "name": "Motor",
                         "asset_type": "motor", "metadata": {"archived": True}}]
            raise AssertionError(path)
        with patch.object(api, "active_memberships", new=AsyncMock(return_value=memberships)):
            with patch.object(api, "sb_request", new=AsyncMock(side_effect=sb_side_effect)):
                with self.assertRaises(HTTPException) as raised:
                    await api.require_asset_access(user, "asset-1")
        self.assertEqual(raised.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
