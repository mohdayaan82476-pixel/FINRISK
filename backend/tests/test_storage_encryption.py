import unittest

from cryptography.exceptions import InvalidTag

from app.services.storage_encryption import decrypt_or_legacy, encrypt_bytes


class StorageEncryptionTests(unittest.TestCase):
    def test_encryption_round_trip_and_purpose_binding(self):
        plaintext = b"sensitive financial evidence"
        encrypted = encrypt_bytes(plaintext, "document")

        decrypted, was_encrypted = decrypt_or_legacy(encrypted, "document")

        self.assertTrue(was_encrypted)
        self.assertEqual(decrypted, plaintext)
        with self.assertRaises(InvalidTag):
            decrypt_or_legacy(encrypted, "faiss-metadata")

    def test_encrypted_data_tampering_is_rejected(self):
        encrypted = bytearray(encrypt_bytes(b"private", "local-database"))
        encrypted[-1] ^= 0x01

        with self.assertRaises(InvalidTag):
            decrypt_or_legacy(bytes(encrypted), "local-database")

    def test_legacy_plaintext_is_identified_for_safe_migration(self):
        plaintext, was_encrypted = decrypt_or_legacy(b"legacy data", "document")

        self.assertFalse(was_encrypted)
        self.assertEqual(plaintext, b"legacy data")


if __name__ == "__main__":
    unittest.main()
