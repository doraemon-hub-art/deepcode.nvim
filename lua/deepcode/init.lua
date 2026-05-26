local rpc = require("deepcode.rpc")
local ui = require("deepcode.ui")

local M = {}

local chat_visible = false
local config = {
  settings_path = vim.fn.expand("~/.deepcode/settings.json"),
}

function M.setup(opts)
  opts = opts or {}
  config = vim.tbl_deep_extend("force", config, opts)
  rpc.setup(config)
end

function M.toggle_chat()
  if chat_visible then
    ui.hide()
    chat_visible = false
  else
    rpc.ensure_started()
    ui.show()
    chat_visible = true
  end
end

function M.ask(prompt)
  rpc.ensure_started()
  ui.show()
  rpc.send_prompt(prompt)
end

function M.stop()
  rpc.interrupt()
end

return M
