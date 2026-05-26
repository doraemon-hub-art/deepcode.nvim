local M = {}

local chat_buf = nil
local chat_win = nil
local current_content = ""

local CHAT_WIN_WIDTH_PERCENT = 0.4
local CHAT_WIN_HEIGHT_PERCENT = 0.6

function M.show()
  if chat_win and vim.api.nvim_win_is_valid(chat_win) then
    vim.api.nvim_set_current_win(chat_win)
    return
  end

  local cols = vim.o.columns
  local rows = vim.o.lines - vim.o.cmdheight - 1
  local width = math.floor(cols * CHAT_WIN_WIDTH_PERCENT)
  local height = math.floor(rows * CHAT_WIN_HEIGHT_PERCENT)
  local row = math.floor((rows - height) / 2)
  local col = math.floor((cols - width) / 2)

  chat_buf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_option(chat_buf, "buftype", "nofile")
  vim.api.nvim_buf_set_option(chat_buf, "filetype", "markdown")
  vim.api.nvim_buf_set_name(chat_buf, "deepcode://chat")

  chat_win = vim.api.nvim_open_win(chat_buf, true, {
    relative = "editor",
    width = width,
    height = height,
    row = row,
    col = col,
    style = "minimal",
    border = "rounded",
    title = " Deep Code AI ",
    title_pos = "center",
  })

  local welcome = "# Deep Code AI\n\nAsk me anything about your codebase.\n\nCommands:\n- Type your question and press Enter\n- `:DeepCodeAsk <question>` from command line\n- `:DeepCodeStop` to interrupt\n"
  current_content = welcome
  M.append_content(welcome)
end

function M.hide()
  if chat_win and vim.api.nvim_win_is_valid(chat_win) then
    vim.api.nvim_win_close(chat_win, true)
  end
  chat_win = nil
  chat_buf = nil
  current_content = ""
end

function M.append_content(text)
  if not chat_buf or not vim.api.nvim_buf_is_valid(chat_buf) then
    return
  end
  current_content = current_content .. text
  vim.schedule(function()
    if not chat_buf or not vim.api.nvim_buf_is_valid(chat_buf) then
      return
    end
    vim.api.nvim_buf_set_lines(chat_buf, 0, -1, false, vim.split(current_content, "\n"))
    vim.api.nvim_win_set_cursor(chat_win or 0, { #vim.split(current_content, "\n"), 0 })
  end)
end

function M.on_content_done()
  -- Placeholder for when streaming finishes
end

function M.show_diff_dialog(file_path, diff_preview)
  vim.schedule(function()
    local choice = vim.fn.confirm(
      "Apply changes to " .. vim.fn.fnamemodify(file_path, ":t") .. "?",
      "&Yes\n&No\n&View Diff",
      1
    )

    if choice == 1 then
      require("deepcode.rpc").confirm_mutation(file_path, true)
    elseif choice == 2 then
      require("deepcode.rpc").confirm_mutation(file_path, false)
    elseif choice == 3 then
      M._show_diff_viewer(file_path, diff_preview)
    end
  end)
end

function M._show_diff_viewer(file_path, diff_preview)
  local buf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_option(buf, "buftype", "nofile")
  vim.api.nvim_buf_set_name(buf, "deepcode://diff/" .. vim.fn.fnamemodify(file_path, ":t"))

  local lines = diff_preview and vim.split(diff_preview, "\n") or {}
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.api.nvim_buf_set_option(buf, "modifiable", false)

  local cols = vim.o.columns
  local rows = vim.o.lines - vim.o.cmdheight - 1
  vim.api.nvim_open_win(buf, true, {
    relative = "editor",
    width = math.floor(cols * 0.7),
    height = math.floor(rows * 0.7),
    row = math.floor(rows * 0.15),
    col = math.floor(cols * 0.15),
    style = "minimal",
    border = "rounded",
    title = " Diff Preview: " .. vim.fn.fnamemodify(file_path, ":t") .. " ",
    title_pos = "center",
  })

  -- Keymaps for diff viewer
  local opts = { buffer = buf, nowait = true }
  vim.keymap.set("n", "y", function()
    vim.api.nvim_win_close(0, true)
    require("deepcode.rpc").confirm_mutation(file_path, true)
  end, opts)
  vim.keymap.set("n", "n", function()
    vim.api.nvim_win_close(0, true)
    require("deepcode.rpc").confirm_mutation(file_path, false)
  end, opts)
  vim.keymap.set("n", "q", function()
    vim.api.nvim_win_close(0, true)
  end, opts)

  vim.api.nvim_buf_set_keymap(buf, "n", "q", ":q<CR>", { silent = true })
end

return M
