if vim.g.loaded_deepcode then
  return
end
vim.g.loaded_deepcode = true

vim.api.nvim_create_user_command("DeepCode", function(opts)
  require("deepcode").toggle_chat()
end, { desc = "Toggle Deep Code AI chat window" })

vim.api.nvim_create_user_command("DeepCodeAsk", function(opts)
  require("deepcode").ask(opts.args)
end, { nargs = 1, desc = "Ask Deep Code a question" })

vim.api.nvim_create_user_command("DeepCodeStop", function()
  require("deepcode").stop()
end, { desc = "Stop current Deep Code response" })
