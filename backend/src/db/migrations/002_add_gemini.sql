-- Ajout du modèle Gemini sans modifier les modèles existants
INSERT OR IGNORE INTO model_configs
  (id, provider, model_name, display_name, supports_streaming, supports_vision, is_active)
VALUES
  ('m-gemini', 'gemini', 'gemini-3.6-flash', 'TERANGA (Gemini 3.6 Flash)', 1, 1, 1);
